# known constraints

these are facts future agents should preserve unless explicitly asked to retest them.

## hosts and user

- flake attrs: `.#nixosConfigurations.laptop` and `.#nixosConfigurations.desktop`
- hostnames: `sfnix` (laptop), `sfub` (desktop)
- normal user: `sf` (`modules/user.nix`)
- home-manager is integrated as a nixos module, not run as a separate standalone flake.
- shared system modules go through `modules/common.nix`.
- laptop-only: `hosts/laptop/{bluetooth,keyboard,lid,hardware-configuration}.nix`
- desktop-only: `hosts/desktop/{nvidia,wifi,bluetooth,hardware-configuration}.nix`
- desktop install target is the kingston sata ssd by-id `ata-KINGSTON_SA400S37240G_50026B7785D7AA0E`. ubuntu lives on the samsung nvme. do not format the samsung in the desktop install runbook.

## flakes see tracked files only
if a nix expression imports or reads a new file, that file must be tracked by git before `nix eval` can see it.

this includes `home/files/**` (toml, scripts, images), not just `*.nix`.

usually:

```bash
git add path/to/new-file
nixrebuild --eval
```

if eval says a path is not tracked, do not debug nixpkgs. add the file.
`nixrebuild --eval` is the agent dry-run. it must refuse untracked nix-read files.

## bluetooth hardware

AirPods audio is load-bearing and adapter-specific on this laptop.

known controllers:

```text
usb csr dongle (USE FOR AIRPODS):  00:1A:7D:DA:71:13
internal realtek/lite-on (DISABLE): F4:6A:DD:26:38:42
AirPods MAC:                        2C:32:6A:C1:8D:00
```

`hosts/laptop/bluetooth.nix` intentionally:

- keeps the **CSR USB dongle up** for bluetooth audio
- forces the **internal Realtek controller down**
- runs `bluetoothd -P headset` so HFP cannot race A2DP
- disables btusb autosuspend

desktop bluetooth is a separate module with none of that policy.
Do not invert adapter policy as "cleanup". Docs and code must match.

Working AirPods session requires **all** of:

- bond on CSR with `LinkKey Type` 4 or 7 (not 0)
- ACL `AUTH ENCRYPT` (encryption completed)
- A2DP `MediaTransport1` present
- PipeWire sink visible in `wpctl status`

`Connected: yes` alone is not success. Common false success: ACL up, encryption missing, `avdtp Permission denied (13)`, no sink.

User recovery helper:

```text
airpods-fix           # soft reconnect
airpods-fix --status
airpods-fix --pair    # white-flashing in case, then in-ears when prompted
airpods-fix --reset-bt
```

If bluetooth is changed, verify controller state, bluetoothd flags, encryption/transport, and sink state. Read `docs/runbooks/bluetooth.md` first.

## sway

sway is the primary desktop session. the previous wayland compositor was removed from the active configuration and stale compositor-specific files should not be reintroduced as "cleanup".

managed source:

```text
home/files/sway/config
```

runtime target:

```text
~/.config/sway/config
```

home-manager owns the runtime file.

## keyboard

caps lock behavior on the laptop is managed by kmonad in `hosts/laptop/keyboard.nix`.

intended behavior:

- single/hold caps emits super/meta
- fast double-tap caps emits caps lock

fn-row media keys are handled in sway as `XF86...` keysyms.

## user config ownership

home-manager owns important files under `~/.config`, including sway, kitty, fuzzel, swaync, gtk, mimeapps, i3status-rust, and herdr config.

manual ui edits may work temporarily, but they are not durable until represented in this repo.

exception: vs code `settings.json` and `keybindings.json` are one-time templates — after initial placement, the user owns them and rebuilds do not overwrite (see `docs/decisions.md`).

## vs code

extensions are nix-managed. the extensions directory (`~/.vscode/extensions/`) contains symlinks to nix store paths.

`mutableExtensionsDir` must stay OFF. turning it on causes vs code to ignore `.extensions-immutable.json` and mark all nix-managed extensions as removed.

settings and keybindings are template-managed via `home.activation.placeVscodeTemplates` using `files/vscode/place-templates.sh`. do not use home-manager's `userSettings` or `keybindings` options — they create read-only symlinks that break vs code's ability to persist user changes.

the atacol theme is placed via `home.file` into `~/.vscode/extensions/local.atacol-0.0.1/`.

## herdr

package:

```text
pkgs/herdr.nix
```

system install:

```text
modules/herdr.nix
```

user config:

```text
home/sf.nix
```

runtime logs, sockets, and session files under `~/.config/herdr/` are state, not source.

## roblox

player is **Sober** (`org.vinegarhq.Sober`) from Flathub, declared in
`modules/flatpak.nix`. not a wine prefix. Hyperion killed grapejuice /
vinegar / proton in 2024.

gpu on sfnix is AMD Barcelo, not nvidia. do not copy sfub nvidia ICD env into
the laptop launcher. desktop nvidia is `hosts/desktop/nvidia.nix` (proprietary
userspace + nvidia open kernel module, not nouveau).

in-app login FunCaptcha never finishes in Sober's webview. log in on
roblox.com in firefox, then Play (opens `roblox-player://`).

## browser-only mullvad

`bmullvad` is the mullvad CLI for browsers only. it owns netns `vpn-browser`.
identity is `~/.config/wireguard/bmullvad.conf`; the peer comes from
`~/.config/bmullvad/peer` (via `bmullvad relay set location`).
default location is Amsterdam (`nl ams`). it is not system `mullvad` and it
does not change host routing or tailscale.

`cloak` and `mullvad-browser` join that netns at launch if it is up, else
clearnet. firefox stays on the host net. there is no `mullvad-sg`.

Cloak CDP is always host `127.0.0.1:9222`. when chrome is in `vpn-browser`,
`vpn-netns-cdp` forwards that port into the netns. do not Funnel 9222.

launch-time join only: `bmullvad connect` does not move windows already open.

## WebGPU on sfnix

The laptop's Mesa RADV driver exposes Vulkan `shaderFloat16` and
`storageBuffer16BitAccess`. NeDO tests both the browser's `shader-f16`
device request and canvas rendering; a non-null adapter alone is not a pass.
Firefox release needs `dom.webgpu.enabled=true`. Chromium needs Vulkan for
Dawn but uses ANGLE OpenGL for Wayland compositing (`--use-angle=gl`).
Cloak 146 defaults to SwiftShader on COSMIC for video playback. Its Vulkan
compositor reports that its Wayland surface is unsupported. The experimental
`CLOAK_RENDERER=vulkan cloak` path still uses `steam-run`, but is not the daily
default. The render mode does not change browser VPN routing.
