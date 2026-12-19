use serde_json::{json, Value};
use std::{
    collections::{hash_map::DefaultHasher, HashMap},
    env,
    fs::{self, File},
    hash::{Hash, Hasher},
    io::{self, Read},
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, SystemTime},
};
use tiny_http::{Header, Method, Request, Response, Server};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const CONVERT: &str = include_str!("../convert.py");
const BLENDER: &str = env!("BLENDER");

fn accepts(p: &Path) -> bool {
    matches!(ext(p).as_str(), "blend" | "glb") && !p.is_symlink() && p.is_file()
}
fn ext(p: &Path) -> String {
    p.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}
fn fingerprint(p: &Path, scene: i32) -> Result<String> {
    let m = fs::symlink_metadata(p)?;
    if !m.is_file() {
        return Err("File unavailable".into());
    }
    let mut h = DefaultHasher::new();
    (p, m.len(), m.modified()?, scene, BLENDER, CONVERT).hash(&mut h);
    Ok(format!("{:016x}", h.finish()))
}
struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
struct Viewer {
    work: Temp,
    cache: PathBuf,
    paths: Vec<PathBuf>,
    roots: Vec<PathBuf>,
    blobs: HashMap<String, PathBuf>,
    names: HashMap<usize, String>,
}
impl Viewer {
    fn add(&mut self, p: PathBuf) -> usize {
        if let Some(i) = self.paths.iter().position(|q| q == &p) {
            return i;
        }
        self.paths.push(p);
        self.paths.len() - 1
    }
    fn catalog(&mut self) -> Value {
        for root in self.roots.clone() {
            if let Ok(entries) = fs::read_dir(root) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if accepts(&p) {
                        self.add(p);
                    }
                }
            }
        }
        let mut files = Vec::new();
        for (i, p) in self.paths.iter().enumerate() {
            let Ok(key) = fingerprint(p, -1) else {
                continue;
            };
            let Some(modified) = p.metadata().ok().and_then(|m| m.modified().ok()) else {
                continue;
            };
            let name = self.names.get(&i).cloned().unwrap_or_else(|| {
                p.file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned()
            });
            files.push((modified,json!({"id":i,"name":name,"key":key,"type":ext(p),"upload":self.names.contains_key(&i)})));
        }
        files.sort_by_key(|f| std::cmp::Reverse(f.0));
        json!(files.into_iter().map(|f| f.1).collect::<Vec<_>>())
    }
    fn upload(&mut self, req: &mut Request) -> Result<usize> {
        const LIMIT: usize = 512 * 1024 * 1024;
        let size = req
            .body_length()
            .filter(|s| *s > 0 && *s <= LIMIT)
            .ok_or("Sürükleme sınırı 512 MiB. Daha büyük dosyalar için Birlikte Aç’ı kullan.")?;
        let name: String = serde_json::from_str(header(req, "X-File").ok_or("Missing filename")?)?;
        let kind = ext(Path::new(&name));
        if !matches!(kind.as_str(), "glb" | "blend") {
            return Err("Bir .blend veya .glb dosyası seç.".into());
        }
        let p = self
            .work
            .0
            .join(format!("drop-{}.{}", self.paths.len(), kind));
        let mut file = File::create(&p)?;
        if io::copy(&mut req.as_reader().take(size as u64), &mut file)? != size as u64 {
            return Err("Incomplete file".into());
        }
        let id = self.add(p);
        self.names.insert(id, name);
        Ok(id)
    }
    fn convert(&mut self, id: usize, scene: i32) -> Result<Value> {
        let p = self.paths.get(id).ok_or("Unknown file")?;
        let key = fingerprint(p, scene)?;
        if ext(p) == "glb" {
            self.blobs.insert(key.clone(), p.clone());
            return Ok(json!({"key":key}));
        }
        let cache = if self.names.contains_key(&id) {
            &self.work.0
        } else {
            &self.cache
        };
        let dir = cache.join(&key);
        let cached = dir.join("scene.glb").is_file() && dir.join("meta.json").is_file();
        if !cached {
            let scratch = Temp(self.work.0.join("export"));
            fs::create_dir(&scratch.0)?;
            let status = Command::new(env!("TIMEOUT"))
                .args([
                    "-k",
                    "4",
                    "180",
                    env!("BWRAP"),
                    "--unshare-all",
                    "--die-with-parent",
                    "--clearenv",
                    "--ro-bind",
                    "/nix/store",
                    "/nix/store",
                    "--proc",
                    "/proc",
                    "--dev",
                    "/dev",
                    "--tmpfs",
                    "/tmp",
                    "--dir",
                    "/home/viewer",
                    "--setenv",
                    "HOME",
                    "/home/viewer",
                    "--ro-bind",
                ])
                .arg(p)
                .args(["/in/scene.blend", "--ro-bind"])
                .arg(self.work.0.join("convert.py"))
                .args(["/convert.py", "--bind"])
                .arg(&scratch.0)
                .args([
                    "/out",
                    "--chdir",
                    "/out",
                    BLENDER,
                    "-b",
                    "-t",
                    "4",
                    "--factory-startup",
                    "--disable-autoexec",
                    "--offline-mode",
                    "/in/scene.blend",
                    "--python-exit-code",
                    "1",
                    "--python",
                    "/convert.py",
                    "--",
                ])
                .arg(scene.to_string())
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .status()?;
            if !status.success() {
                return Err(if status.code() == Some(124) {
                    "Blender dönüşümü üç dakikayı aştı."
                } else {
                    "Sahne aktarılamadı. Dosyayı Blender’da kontrol et."
                }
                .into());
            }
            if key != fingerprint(p, scene)? {
                return Err("Kaynak dosya değişti. Sahneyi yeniden yükle.".into());
            }
            for f in ["scene.glb", "meta.json"] {
                if !fs::symlink_metadata(scratch.0.join(f))?.is_file() {
                    return Err("Invalid export".into());
                }
            }
            if let Err(e) = fs::rename(&scratch.0, &dir) {
                if !dir.is_dir() {
                    return Err(e.into());
                }
            }
        }
        let mut meta: Value = serde_json::from_reader(File::open(dir.join("meta.json"))?)?;
        meta["key"] = json!(key);
        meta["cached"] = json!(cached);
        self.blobs.insert(key, dir.join("scene.glb"));
        Ok(meta)
    }
    fn post(&mut self, path: &str, req: &mut Request) -> Result<Value> {
        let parts: Vec<_> = path.split('/').collect();
        match parts.as_slice() {
            ["upload"] => Ok(json!(self.upload(req)?)),
            ["convert", id, scene] => self.convert(id.parse()?, scene.parse()?),
            ["edit", id] => {
                let idx: usize = id.parse()?;
                let p = self
                    .paths
                    .get(idx)
                    .filter(|p| accepts(p) && ext(p) == "blend" && !self.names.contains_key(&idx))
                    .ok_or("Use the original file in Blender")?;
                Command::new(BLENDER)
                    .arg("--disable-autoexec")
                    .arg(p)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .spawn()?;
                Ok(json!(true))
            }
            _ => Err("Invalid action".into()),
        }
    }
}
fn header<'a>(req: &'a Request, key: &'static str) -> Option<&'a str> {
    req.headers()
        .iter()
        .find(|h| h.field.equiv(key))
        .map(|h| h.value.as_str())
}
fn reply<R: Read>(req: Request, r: Response<R>, mime: &str) {
    reply_page(req, r, mime, false);
}
fn reply_page<R: Read>(req: Request, mut r: Response<R>, mime: &str, panel: bool) {
    let parent = if panel { EXOCORTEX } else { "'none'" };
    for (k,v) in [
        ("Content-Type",mime),("X-Content-Type-Options","nosniff"),("Referrer-Policy","no-referrer"),
        ("Cache-Control","no-store"),("Cross-Origin-Resource-Policy","same-origin"),
        ("Content-Security-Policy",format!("default-src 'none'; frame-ancestors {parent}; base-uri 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data:; worker-src blob:").as_str()) ] {
        r.add_header(Header::from_bytes(k,v).unwrap());
    }
    let _ = req.respond(r);
}
fn respond(req: Request, result: Result<Value>) {
    match result {
        Ok(v) => reply(
            req,
            Response::from_string(v.to_string()),
            "application/json",
        ),
        Err(e) => reply(
            req,
            Response::from_string(e.to_string()).with_status_code(422),
            "text/plain; charset=utf-8",
        ),
    }
}
fn prune(cache: &Path) {
    let mut sizes = Vec::new();
    for e in fs::read_dir(cache).into_iter().flatten().flatten() {
        let n = e.file_name();
        let n = n.to_string_lossy();
        if n.starts_with(".session-") && n.len() == 57 && !e.path().is_symlink() {
            if e.metadata()
                .and_then(|m| m.modified())
                .is_ok_and(|t| t.elapsed().is_ok_and(|d| d.as_secs() > 86400))
            {
                let _ = fs::remove_dir_all(e.path());
            }
            continue;
        }
        if n.len() != 16 || !n.bytes().all(|b| b.is_ascii_hexdigit()) || e.path().is_symlink() {
            continue;
        }
        if let Ok(m) = e.path().join("scene.glb").metadata() {
            sizes.push((
                m.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                m.len(),
                e.path(),
            ));
        }
    }
    sizes.sort_by_key(|s| std::cmp::Reverse(s.0));
    let mut size = 0;
    for (time, len, path) in sizes {
        size += len;
        if size > 2_147_483_648 || time.elapsed().is_ok_and(|a| a.as_secs() > 30 * 86400) {
            let _ = fs::remove_dir_all(path);
        }
    }
}
const EXOCORTEX: &str = "https://exocortex.net.colak.sh";

// One request, one loopback port. The browser keeps the proof out of the
// readiness probe. No file or program argument can enter through the link.
fn panel_request(uri: &str) -> Result<(&str, u16)> {
    let key = uri.strip_prefix("blend-view://panel/").ok_or("Invalid panel request")?;
    if key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid panel request".into());
    }
    let port = 49152 + u16::from_str_radix(&key[60..], 16)? % 16384;
    Ok((key, port))
}

fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let panel = if args.first().is_some_and(|a| a == "--panel") {
        if args.len() != 2 { return Err("Expected one panel link".into()); }
        Some(panel_request(args[1].to_str().ok_or("Invalid panel request")?)?)
    } else {
        None
    };
    let home = PathBuf::from(env::var_os("HOME").ok_or("No home")?);
    let cache = env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".cache"))
        .join("blend-view");
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&cache)?;
    prune(&cache);
    let mut random = [0u8; 24];
    File::open("/dev/urandom")?.read_exact(&mut random)?;
    let token = random
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let work = Temp(cache.join(format!(".session-{token}")));
    fs::create_dir(&work.0)?;
    fs::write(work.0.join("convert.py"), CONVERT)?;
    let mut v = Viewer {
        work,
        cache,
        paths: vec![],
        roots: vec![
            home.join("Downloads"),
            home.join("Documents/Blender"),
            home.join("workspace/iz-render-lab/scenes"),
        ],
        blobs: HashMap::new(),
        names: HashMap::new(),
    };
    let mut serve = false;
    let mut initial = None;
    for arg in args.iter().filter(|_| panel.is_none()) {
        if arg == "--serve" {
            serve = true;
            continue;
        }
        if arg == "--help" {
            println!("blend-view [--serve] [FILE.blend | FILE.glb | DIRECTORY]");
            return Ok(());
        }
        let p = fs::canonicalize(arg)?;
        if p.is_dir() {
            v.roots.insert(0, p);
        } else if accepts(&p) {
            let id = v.add(p);
            initial.get_or_insert(id);
        } else {
            return Err("Expected .blend, .glb or a directory".into());
        }
    }
    let port = panel.map_or(0, |(_, port)| port);
    let server = Server::http(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    let host = server.server_addr().to_string();
    let origin = format!("http://{host}");
    let prefix = format!("/{token}/");
    let url = format!("{origin}{prefix}");
    if serve {
        println!("{url}");
    } else if panel.is_none() {
        Command::new(env!("FIREFOX"))
            .args(["--new-tab", &url])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .spawn()?;
    }
    // Keep one export in flight. The tab refreshes the catalog while open.
    let mut waiting = panel.is_some();
    while let Some(mut req) = server.recv_timeout(Duration::from_secs(if waiting { 75 } else { 600 }))? {
        if let Some((key, _)) = panel {
            if waiting && req.method() == &Method::Get
                && req.url() == format!("/panel/{}", &key[16..])
                && header(&req, "Host") == Some(host.as_str())
                && header(&req, "Origin") == Some(EXOCORTEX)
            {
                let body = json!({"proof": &key[..16], "token": token});
                let response = Response::from_string(body.to_string()).with_header(
                    Header::from_bytes("Access-Control-Allow-Origin", EXOCORTEX).unwrap()
                );
                reply(req, response, "application/json");
                continue;
            }
        }
        let Some(path) = req
            .url()
            .strip_prefix(&prefix)
            .map(str::to_owned)
            .filter(|_| header(&req, "Host") == Some(host.as_str()))
        else {
            let _ = req.respond(Response::empty(404));
            continue;
        };
        if req.method() == &Method::Post && header(&req, "Origin") == Some(origin.as_str()) {
            let result = v.post(&path, &mut req);
            respond(req, result);
            continue;
        }
        if req.method() != &Method::Get {
            let _ = req.respond(Response::empty(403));
            continue;
        }
        match path.as_str() {
            "" => {
                waiting = false;
                reply_page(req, Response::from_data(&include_bytes!("../index.html")[..]),
                           "text/html; charset=utf-8", panel.is_some());
            }
            "icon.svg" => reply(
                req,
                Response::from_data(&include_bytes!("../icon.svg")[..]),
                "image/svg+xml",
            ),
            "style.css" => reply(
                req,
                Response::from_data(&include_bytes!("../style.css")[..]),
                "text/css",
            ),
            "viewer.js" => reply(
                req,
                Response::from_data(&include_bytes!("../viewer.js")[..]),
                "text/javascript",
            ),
            "view.wasm" => reply(
                req,
                Response::from_data(&include_bytes!("../view.wasm")[..]),
                "application/wasm",
            ),
            "catalog" => respond(req, Ok(json!({"files":v.catalog(),"initial":initial}))),
            _ => {
                let file = path
                    .strip_prefix("asset/")
                    .and_then(|k| v.blobs.get(k))
                    .and_then(|p| File::open(p).ok());
                if let Some(f) = file {
                    reply(req, Response::from_file(f), "model/gltf-binary")
                } else {
                    let _ = req.respond(Response::empty(404));
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod panel_tests {
    use super::*;
    #[test]
    fn only_one_opaque_panel_id() {
        let link = format!("blend-view://panel/{}", "f".repeat(64));
        assert_eq!(panel_request(&link).unwrap().1, 65535);
        for bad in ["blend-view://panel/123", "blend-view://open", "file:///tmp/a.blend",
                    &format!("{link}?file=foo"), &format!("{link}/")] {
            assert!(panel_request(bad).is_err());
        }
    }
}
