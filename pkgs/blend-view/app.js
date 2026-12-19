import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';

const $ = id => document.getElementById(id);
const icons = {
 folder:'M3 18V5h6l2 3h10v3M3 19l3-8h16l-3 8Z',
 download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
 launch:'M13 4h7v7M20 4 10 14M9 5H4v15h15v-5',
 expand:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5',
 layers:'M2 8l10-5 10 5-10 5ZM2 12l10 5 10-5M2 16l10 5 10-5',
 fit:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M9 9h6v6H9Z',
 camera:'M3 6h12v12H3ZM15 10l6-4v12l-6-4Z',
 wire:'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10',
 list:'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
 close:'M5 5l14 14M5 19 19 5', refresh:'M20 10a8 8 0 1 0-2 8M20 4v6h-6',
 eye:'M2 12Q12-3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 off:'M3 3l18 18M9 6Q16 4 22 12l-3 4M5 8l-3 4q6 9 14 5',
 play:'M7 4 20 12 7 20Z',pause:'M6 5h4v14H6ZM14 5h4v14h-4Z',
 prev:'m15 6-6 6 6 6',next:'m9 6 6 6-6 6',
 back:'M5 5v14m13-13-9 6 9 6Z',end:'M19 5v14M6 6l9 6-9 6Z',
 loop:'M4 11V9a3 3 0 0 1 3-3h13m-3-3 3 3-3 3M20 13v2a3 3 0 0 1-3 3H4m3 3-3-3 3-3'
};
function icon(el, name) {
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
 svg.innerHTML='<path fill="'+(['play','pause'].includes(name)?'currentColor':'none')+'" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.65" d="'+icons[name]+'"/>';
 el.querySelector('svg')?.remove();el.prepend(svg);
 if(el.title)el.setAttribute('aria-label',el.title);
}
document.querySelectorAll('[data-icon]').forEach(el=>icon(el,el.dataset.icon));
const pressed=(id,yes)=>$(id).setAttribute('aria-pressed',String(!!yes));
const footer=document.querySelector('footer'),aside=document.querySelector('aside');
const msg=(s,busy=false)=>{
 $('message').hidden=!s;$('message').textContent=s;$('message').classList.toggle('busy',busy);
};
const error=e=>msg(e.message || String(e));
window.addEventListener('unhandledrejection',e=>error(e.reason));
window.addEventListener('error',e=>msg(e.message));
async function request(path,opts) {
 const r=await fetch(path,opts);
 if(!r.ok)throw Error((await r.text()) || 'Dosya açılamadı');
 return r;
}
const post=async(path,opts)=> (await request(path,{method:'POST',...opts})).json();
const wasm=(await WebAssembly.instantiateStreaming(fetch('view.wasm'))).instance.exports;
const stage=$('stage'), renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'high-performance'});
const canvas=renderer.domElement;
$('canvasBox').append(canvas);
renderer.toneMapping=T.ACESFilmicToneMapping;
renderer.toneMappingExposure=0.97;
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=T.PCFShadowMap;
const world=new T.Scene(), free=new T.PerspectiveCamera(), ray=new T.Raycaster();
const sky=new T.HemisphereLight(0xfff8ea,0xa5bede,0.58);
const sun=new T.DirectionalLight(0xffefd9,2.55);
sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);
sun.shadow.bias=-0.00025;sun.shadow.radius=2;
world.add(sky,sun,sun.target);
const pm=new T.PMREMGenerator(renderer), room=new RoomEnvironment();
world.environment=pm.fromScene(room,0.04,0.1,100, {size:128}).texture;
world.environmentIntensity=0.37;
pm.dispose();room.dispose();
const manager=new T.LoadingManager();
manager.setURLModifier(url=>{
 if(/^(blob:|data:)/.test(url))return url;
 throw Error('Dış dosya bağlantısı var. Dokuları GLB içine paketle.');
});
const loader=new GLTFLoader(manager);
let files=[],current,meta={},model,mixer,sceneCam,lock=false,loading=false;
let selected,solo=false,wire=false,repeat=true,frame=-1,clipStart=0;
let objects=[],drawRequest=0,prev=0,scale=1,dirty=true,boxHelper,clip,region;
const names=new Map(),hidden=new Set(),rows=new Map();
const vec=()=>new T.Vector3();
const bounds=o=>new T.Box3().setFromObject(o).getBoundingSphere(new T.Sphere());
const ratio=()=>stage.clientWidth/Math.max(1,stage.clientHeight);
const inFrame=()=>lock && sceneCam;
function schedule(){if(!drawRequest)drawRequest=requestAnimationFrame(draw)}
function invalidate(){dirty=true;schedule()}
new ResizeObserver(invalidate).observe(stage);

function draw(t){
 drawRequest=0;
 if(!model || document.hidden)return;
 const dt=prev?t-prev:0;
 prev=wasm.playing()?t:0;
 const f=wasm.tick(dt,repeat);
 if(!wasm.playing() && prev){prev=0;icon($('play'),'play');dirty=true}
 const nextScale=wasm.playing()?wasm.budget(dt):1;
 if(scale!==nextScale){dirty=true;scale=nextScale}
 if(frame!==f){
   frame=f;
   if(mixer)mixer.setTime(clipStart+frame/meta.fps);
   showFrame();
   dirty=true;
 }
 if(dirty){
   dirty=false;
   const w=stage.clientWidth,h=stage.clientHeight;
   const aspect=inFrame()?meta.aspect:ratio();
   const cw=Math.max(1,Math.round(Math.min(w,h*aspect))),ch=Math.max(1,Math.round(Math.min(h,w/aspect)));
   const dpr=Math.min(devicePixelRatio,1.6,Math.sqrt(3400000/(cw*ch)))*scale;
   const rw=Math.round(cw*dpr),rh=Math.round(ch*dpr);
   if(canvas.width!==rw||canvas.height!==rh)renderer.setSize(rw,rh,false);
   canvas.style.width=cw+'px';canvas.style.height=ch+'px';
   const cam=inFrame()||free;
   if(cam===free){
     free.position.set(wasm.pose(0),wasm.pose(1),wasm.pose(2));
     free.lookAt(wasm.pose(3),wasm.pose(4),wasm.pose(5));
     free.fov=wasm.pose(6);free.near=wasm.pose(7);free.far=wasm.pose(8);free.aspect=aspect;
     free.updateProjectionMatrix();
   }
   if(boxHelper)boxHelper.update();
   renderer.render(world,cam);
 }
 if(wasm.playing())schedule();
}
function showFrame(){
 const n=frame+meta.start;
 $('scrub').value=n;
 $('scrub').style.setProperty('--at',100*frame/Math.max(1,meta.end-meta.start)+'%');
 if(document.activeElement!==$('frame'))$('frame').value=n;
 const buttons=Array.from($('markers').children);
 const active=buttons.findLast(b=>+b.dataset.frame<=n);
 for(const b of buttons)b.classList.toggle('active',b===active);
}
function seek(n){
 wasm.seek(n-meta.start);prev=0;icon($('play'),'play');invalidate();
}
function toggle(){
 if(!clip)return;
 wasm.play(!wasm.playing());prev=0;icon($('play'),wasm.playing()?'pause':'play');invalidate();
}
function timeline(){
 footer.hidden=!clip;
 $('markers').replaceChildren();
 if(!clip)return;
 for(const id of ['scrub','frame']){
   $(id).min=meta.start;$(id).max=meta.end;$(id).value=meta.start;
 }
 $('last').textContent='/ '+meta.end;
 $('fps').textContent=Number(meta.fps.toFixed(2))+' fps';
 const list=meta.markers.filter(([f])=>f>=meta.start && f<=meta.end);
 list.forEach(([n,label],i)=>{
   const b=document.createElement('button');
   b.textContent=label;b.dataset.frame=n;b.title=label+' · '+n;
   const width=meta.end-meta.start+1;
   b.style.left=(n-meta.start)*100/width+'%';
   b.style.width=((list[i+1]?.[0]??meta.end+1)-n)*100/width+'%';
   b.onclick=()=>seek(n);$('markers').append(b);
 });
}
function fit(o){
 const b=bounds(o||model);
 wasm.fit(...b.center.toArray(),b.radius,ratio());
 lock=false;pressed('camera',false);invalidate();
}
function camera(){
 if(!sceneCam)return;
 lock=true;pressed('camera',true);invalidate();
}
function unlock(){
 if(!inFrame())return;
 const p=sceneCam.getWorldPosition(vec()),d=sceneCam.getWorldDirection(vec());
 const dist=Math.max(0.001,region.center.clone().sub(p).dot(d));
 const fov=sceneCam.isPerspectiveCamera?sceneCam.fov:2*Math.atan(sceneCam.top/dist)*180/Math.PI;
 const adjusted=2*Math.atan(Math.tan(fov*Math.PI/360)*Math.max(1,meta.aspect/ratio()))*180/Math.PI;
 wasm.camera(...p.toArray(),...d.toArray(),dist,adjusted);
 lock=false;pressed('camera',false);invalidate();
}
function light(){
 let r=region.radius,center=region.center.clone();
 if(sceneCam){
   const p=sceneCam.getWorldPosition(vec()),dir=sceneCam.getWorldDirection(vec());
   const dist=center.clone().sub(p).dot(dir);
   if(dist>0 && sceneCam.isPerspectiveCamera){
     const span=Math.tan(sceneCam.fov*Math.PI/360)*dist*Math.max(1,meta.aspect);
     if(span<r){r=span;center=p.addScaledVector(dir,dist)}
   }
 }
 r=Math.max(0.001,r);
 sun.target.position.copy(center);
 sun.position.copy(center).addScaledVector(new T.Vector3(-0.8,1.7,0.5),r*2);
 Object.assign(sun.shadow.camera,{left:-r,right:r,bottom:-r,top:r,near:r*0.01,far:8*r});
 sun.shadow.camera.updateProjectionMatrix();sun.shadow.normalBias=r*0.0008;
}
function wireframe(v){
 wire=v;pressed('wire',v);
 model?.traverse(o=>{if(o.isMesh)for(const m of [o.material].flat())m.wireframe=v});
 invalidate();
}
function dispose(){
 if(!model)return;
 world.remove(model);
 mixer?.stopAllAction();mixer?.uncacheRoot(model);
 const resources=new Set();
 model.traverse(o=>{
   if(o.geometry)resources.add(o.geometry);
   if(o.skeleton)resources.add(o.skeleton);
   if(o.material)for(const m of [o.material].flat()){
     resources.add(m);
     for(const t of Object.values(m))if(t?.isTexture)resources.add(t);
   }
 });
 for(const r of resources){r.dispose();if(r.isTexture)r.source?.data?.close?.()}
}

function visibility(){
 for(const o of objects){
   o.visible=(!solo || selected===o) && !hidden.has(o);
   const row=rows.get(o);
   if(!row)continue;
   row.classList.toggle('selected',o===selected);
   row.classList.toggle('off',!o.visible);
   const eye=row.lastChild;
   if(eye.dataset.state!==String(o.visible)){
     icon(eye,o.visible?'eye':'off');eye.dataset.state=o.visible;
   }
 }
 pressed('solo',solo);invalidate();
}
function select(o){
 if(boxHelper){
   world.remove(boxHelper);boxHelper.geometry.dispose();boxHelper.material.dispose();boxHelper=null;
 }
 selected=o;$('selection').hidden=!o;
 if(o){
   hidden.delete(o);
   $('object').textContent=names.get(o);
   boxHelper=new T.BoxHelper(o,0xc0f68a);
   boxHelper.material.toneMapped=false;world.add(boxHelper);
   if(!aside.hidden)rows.get(o)?.scrollIntoView({block:'nearest'});
 }else solo=false;
 visibility();
}
function buildList(){
 rows.clear();$('list').replaceChildren();
 if(aside.hidden)return;
 const q=$('filter').value.toLowerCase();
 const fragment=document.createDocumentFragment();
 for(const o of objects){
   const name=names.get(o);
   if(!name.toLowerCase().includes(q))continue;
   const row=document.createElement('div');row.className='row';
   const b=document.createElement('button');b.textContent=b.title=name;
   b.onclick=()=>select(o);b.ondblclick=()=>fit(o);
   const eye=document.createElement('button');eye.title='Göster / gizle';
   eye.onclick=()=>{
     const shown=o.visible;solo=false;
     if(shown){hidden.add(o);if(selected===o)select(null)}
     else hidden.delete(o);
     visibility();
   };
   row.append(b,eye);rows.set(o,row);fragment.append(row);
 }
 $('list').append(fragment);visibility();
}
function collect(g){
 names.clear();hidden.clear();objects=[];
 let triangles=0;
 const group=new Set();
 g.scene.traverse(o=>{
   if(!o.isMesh)return;
   const n=(o.geometry.index||o.geometry.attributes.position).count;
   triangles+=Math.round(n/3)*(o.isInstancedMesh?o.count:1);
   o.castShadow=o.receiveShadow=true;
   // Multi-material glTF meshes are groups of primitives.
   const parent=g.parser.associations.get(o.parent);
   const item=parent?.meshes!==undefined && parent?.nodes!==undefined && o.parent.isGroup?o.parent:o;
   group.add(item);
 });
 objects=[...group];
 for(const o of objects)names.set(o,o.userData.name||o.name||'Mesh '+(names.size+1));
 objects.sort((a,b)=>names.get(a).localeCompare(names.get(b),'tr',{numeric:true}));
 $('stats').textContent=objects.length+' nesne  ·  '+triangles.toLocaleString('tr-TR')+' üçgen';
 $('total').textContent=objects.length;
 $('filter').value='';buildList();
}
function apply(g,m,file){
 select(null);dispose();
 model=g.scene;world.add(model);model.updateMatrixWorld(true);
 current=file;meta=m;
 sceneCam=g.cameras.find(c=>c.userData.name===m.camera)||g.cameras[0];
 clip=g.animations[0];
 meta.start??=0;meta.fps??=30;meta.markers??=[];
 meta.end??=Math.ceil((clip?.duration||0)*meta.fps);
 meta.aspect??=sceneCam?.aspect||ratio();
 clipStart=m.scenes?Math.max(0,m.start/m.fps):0;
 mixer=null;
 if(clip){
   mixer=new T.AnimationMixer(model);
   const action=mixer.clipAction(clip);
   action.setLoop(T.LoopOnce,1);action.clampWhenFinished=true;action.play();
   // Always sample absolute time, including after scrubbing backwards from the final key.
   action.getClip().duration+=1/meta.fps;
 }
 frame=-1;prev=0;scale=1;
 wasm.init(meta.fps,meta.end-meta.start+1);wasm.rate(+$('speed').value);
 $('scenes').replaceChildren(...(meta.scenes||[file.name]).map((name,i)=>new Option(name,i)));
 $('scenes').value=meta.index??0;
 $('scenes').parentNode.hidden=!meta.scenes;
 $('camera').hidden=!sceneCam;
 $('tools').hidden=false;$('reload').hidden=true;
 $('edit').hidden=file.type!=='blend'||file.upload;
 $('save').hidden=false;$('save').href='asset/'+meta.key;
 $('save').download=file.name.replace(/\.[^.]+$/,'')+(meta.scenes?.length>1?'-'+(meta.index+1):'')+'.glb';
 const warnings=[];
 if(meta.staticFallback)warnings.push('Animasyon aktarılamadı. İlk kare gösteriliyor.');
 if(meta.missing)warnings.push(meta.missing+' harici görsel eksik. Blender’da paketle.');
 $('hint').textContent=warnings.join(' ')||'Sürükle · döndür     Sağ tuş · kaydır     Tekerlek · yakınlaş';
 $('hint').classList.toggle('warning',!!warnings.length);
 document.title=file.name+' — Blend View';
 collect(g);timeline();icon($('play'),'play');
 region=bounds(model);light();wireframe(false);fit();if(sceneCam)camera();
 msg('');invalidate();
}
async function refresh(){
 const data=await (await request('catalog')).json();
 if(JSON.stringify(files)!==JSON.stringify(data.files)){
   files=data.files;
   $('files').replaceChildren(...files.map(f=>new Option(f.name,f.id)));
   $('files').hidden=!files.length;
   const entry=files.find(f=>f.id===current?.id);
   if(entry){
     $('files').value=entry.id;
     $('reload').hidden=entry.key===current.key;
   }
 }
 return data.initial;
}
async function load(id,scene=-1){
 if(loading)return;
 document.activeElement?.blur();
 const file=files.find(f=>f.id===Number(id));
 if(!file){msg('Bir .blend veya .glb dosyasını buraya bırak.');return}
 loading=true;
 for(const key of ['files','scenes','open','reload'])$(key).disabled=true;
 if(model)seek(frame+meta.start);
 $('files').value=file.id;
 msg(file.name+' hazırlanıyor…',true);
 try{
   const m=await post('convert/'+file.id+'/'+scene);
   const data=await (await request('asset/'+m.key)).arrayBuffer();
   const g=await loader.parseAsync(data,'');
   if(!g.scene || !g.scene.children.length)throw Error('Dosyada görünür sahne yok.');
   apply(g,m,file);
 }catch(e){
   $('files').value=current?.id??file.id;
   $('scenes').value=meta.index??0;error(e);
 }finally{
   loading=false;
   for(const key of ['files','scenes','open','reload'])$(key).disabled=false;
 }
}
async function drop(f){
 if(!f||loading)return;
 if(!/\.(blend|glb)$/i.test(f.name)){msg('.blend veya .glb dosyası seç.');return}
 msg(f.name+' okunuyor…',true);
 const name=JSON.stringify(f.name).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
 const id=await post('upload',{body:f,headers:{'X-File':name}});
 await refresh();await load(id);
}
function pick(e){
 const r=canvas.getBoundingClientRect();
 ray.setFromCamera({x:(e.clientX-r.x)/r.width*2-1,y:1-(e.clientY-r.y)/r.height*2},inFrame()||free);
 for(const hit of ray.intersectObject(model,true)){
   let o=hit.object;
   while(o&&!names.has(o))o=o.parent;
   if(o?.visible){select(o);return}
 }
 select(null);
}
let drag;
canvas.oncontextmenu=e=>e.preventDefault();
canvas.onpointerdown=e=>{
 canvas.setPointerCapture(e.pointerId);
 drag={x:e.clientX,y:e.clientY,moved:false,pan:e.button!==0||e.shiftKey};
};
canvas.onpointermove=e=>{
 if(!drag||!model)return;
 const x=e.clientX-drag.x,y=e.clientY-drag.y;
 if(!drag.moved && Math.hypot(x,y)<3)return;
 drag.moved=true;drag.x=e.clientX;drag.y=e.clientY;
 unlock();wasm.drag(x,y,canvas.clientHeight,drag.pan);invalidate();
};
canvas.onpointerup=e=>{if(model&&drag&&!drag.moved&&!drag.pan)pick(e);drag=null};
canvas.onpointercancel=()=>drag=null;
canvas.ondblclick=()=>{if(selected)fit(selected)};
canvas.onwheel=e=>{
 e.preventDefault();if(!model)return;
 unlock();wasm.zoom(e.deltaY*(e.deltaMode?20:1));invalidate();
};
$('panel').onclick=()=>{aside.hidden=!aside.hidden;pressed('panel',!aside.hidden);buildList()};
$('close').onclick=$('panel').onclick;
$('filter').oninput=buildList;
$('solo').onclick=()=>{if(selected){solo=!solo;visibility()}};
$('reset').onclick=()=>{hidden.clear();select(null)};
$('clear').onclick=()=>select(null);
$('camera').onclick=()=>{if(lock){unlock();invalidate()}else camera()};
$('fit').onclick=$('focus').onclick=()=>fit(selected);
$('wire').onclick=()=>wireframe(!wire);
$('fullscreen').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
$('edit').onclick=()=>post('edit/'+current.id);
$('reload').onclick=()=>load(current.id);
$('open').onclick=()=>$('picker').click();
$('picker').onchange=e=>{drop(e.target.files[0]);e.target.value=''};
$('files').onchange=e=>load(e.target.value);
$('scenes').onchange=e=>load(current.id,e.target.value);
$('play').onclick=toggle;
$('loop').onclick=()=>{repeat=!repeat;pressed('loop',repeat)};
$('speed').onchange=e=>{wasm.rate(+e.target.value);e.target.blur()};
$('scrub').oninput=e=>seek(+e.target.value);
$('frame').onchange=e=>{const n=+e.target.value;e.target.blur();seek(n);e.target.value=Math.min(meta.end,Math.max(meta.start,n))};
$('frame').onkeydown=e=>{if(e.key==='Enter')e.target.blur()};
$('back').onclick=()=>seek(meta.start);$('end').onclick=()=>seek(meta.end);
$('prev').onclick=()=>seek(meta.start+frame-1);$('next').onclick=()=>seek(meta.start+frame+1);
$('message').onclick=()=>{if(model&&!loading)msg('')};
window.ondragover=e=>{e.preventDefault();$('drop').hidden=false};
window.ondragleave=e=>{if(!e.relatedTarget)$('drop').hidden=true};
window.ondrop=e=>{e.preventDefault();$('drop').hidden=true;drop(e.dataTransfer.files[0])};
document.onvisibilitychange=()=>{prev=0;invalidate()};
document.onkeydown=e=>{
 if(e.ctrlKey&&e.key==='o'){e.preventDefault();$('open').click();return}
 if(!model||loading||e.altKey||e.ctrlKey||e.metaKey||e.target.matches('input:not([type=range]),select'))return;
 if(!clip&&[' ','ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
 const command=({ArrowLeft:'prev',ArrowRight:'next',Home:'back',End:'end',' ':'play',f:'fit',c:'camera',o:'panel',w:'wire',i:'solo',Escape:'clear'})[e.key];
 if(command){e.preventDefault();$(command).click()}
};
canvas.addEventListener('webglcontextlost',()=>msg('Grafik bağlamı kayboldu. Sayfayı yenile.'));
const initial=await refresh();
if (window.parent !== window) window.parent.postMessage('blend-view:ready','https://exocortex.net.colak.sh');
await load(initial??files[0]?.id);
setInterval(()=>{if(!loading)refresh().catch(()=>msg('Oturum kapandı. Blend View’ı yeniden aç.'))},6000);
