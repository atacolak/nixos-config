# verification cheatsheet

use the smallest verification that proves the change. do not perform theatrical rebuilds for docs-only edits.

## nix evaluation

```bash
cd /home/sf/nixos-config
nix eval --raw .#nixosConfigurations.laptop.config.system.build.toplevel
```

## switch system

```bash
cd /home/sf/nixos-config
sudo nixos-rebuild switch --flake .#laptop
readlink /run/current-system
```

## home-manager as nixos service

```bash
systemctl --no-pager status home-manager-sf.service
systemctl --no-pager is-active home-manager-sf.service
```

check a managed file:

```bash
readlink ~/.config/sway/config
readlink ~/.config/herdr/config.toml
```

## sway

from inside the graphical sway session:

```bash
swaymsg -t get_version
swaymsg -t get_inputs
swaymsg -t get_tree
```

from ssh, find the live socket first:

```bash
find /run/user/1000 -maxdepth 1 -type s -name 'sway-ipc.*.sock'
swaymsg -s /run/user/1000/sway-ipc.*.sock reload
```

## key scripts

```bash
command -v kitty-shade task-terminal audio-toggle audio-input-toggle wmutil i3-spawn-here sway-kill-clean handy
```

On sfnix in COSMIC, **Caps+G** starts recording the full focused display
without audio. A small **REC** timer stays in the corner. Press Caps+G again
or click **Stop & copy** to save the MP4 in `~/Videos/Recordings` (or the
configured Videos folder) and put it on the clipboard. Click the saved
notification to open the folder in Files with that clip selected.
If focus is ambiguous across several displays, pick one in the prompt.
**Caps+A** still toggles floating.

After stopping, check the Wayland clipboard without clearing it:

```bash
wl-paste --list-types
wl-paste --type video/mp4 --no-newline | ffprobe -v error -show_streams -i pipe:0
```

## kmonad keyboard

```bash
systemctl --no-pager status kmonad-internal.service
systemctl --no-pager status kmonad-internal.path
journalctl -b -u kmonad-internal.service --no-pager | tail -80
```

## bluetooth and audio

```bash
airpods-fix --status
bluetoothctl list
hciconfig -a
wpctl status
systemctl --no-pager status bluetooth
tr '\0' ' ' < /proc/$(pgrep -n bluetoothd)/cmdline; echo
journalctl -b -u bluetooth --since '10 min ago' --no-pager
```

expected broad shape:

- CSR dongle `00:1A:7D:DA:71:13` powered/up
- internal Realtek `F4:6A:DD:26:38:42` down/disabled
- bluetoothd cmdline contains `-P headset`
- AirPods success = Connected + AUTH ENCRYPT + MediaTransport + wpctl sink (not Connected alone)
- recovery: `airpods-fix` / `airpods-fix --pair` (see `docs/runbooks/bluetooth.md`)

## herdr

```bash
herdr --version
echo "$HERDR_CONFIG_PATH"
readlink ~/.config/herdr/config.toml
```

## vs code

```bash
# extensions present
ls ~/.vscode/extensions/ | wc -l
cat ~/.vscode/extensions/.extensions-immutable.json | python3 -m json.tool | head -5 2>/dev/null || echo '(no python3, raw check)'

# settings and keybindings are writable regular files (not symlinks)
ls -la ~/.config/Code/User/settings.json ~/.config/Code/User/keybindings.json
# expected: -rw-r--r-- (or -rw-------), NOT lrwxrwxrwx

# atacol theme present
ls ~/.vscode/extensions/local.atacol-0.0.1/

# verify no stale mutable state
[ ! -f ~/.vscode/extensions/.obsolete ] && echo 'no .obsolete — clean'
[ ! -f ~/.vscode/extensions/extensions.json ] && echo 'no extensions.json — immutable mode active'

# activation template script exists
ls /home/sf/nixos-config/files/vscode/
```

## roblox / sober

```bash
command -v flatpak
command -v launch-roblox
flatpak info org.vinegarhq.Sober
xdg-mime query default x-scheme-handler/roblox-player
# expected: org.vinegarhq.Sober.desktop
```

see `docs/runbooks/roblox.md`. first launch downloads the official APK.

## bmullvad / cloak

```bash
command -v bmullvad cloak mullvad-browser
command -v mullvad-sg && echo 'FAIL: mullvad-sg still on PATH' || echo 'mullvad-sg gone'
bmullvad status || true
# after switch on sfnix:
# bmullvad relay set location nl ams
# bmullvad connect -w && bmullvad status -v
# cloak; curl -sS http://127.0.0.1:9222/json/version
```

see `docs/runbooks/bmullvad.md` and `docs/runbooks/cloak.md`.

## git proof

```bash
git status --short
git diff --stat
git diff --cached --stat
```
