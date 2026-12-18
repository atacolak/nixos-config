# bmullvad (browser-only Mullvad)

same verbs as `mullvad`, scoped to `cloak` and `mullvad-browser`. not the host, not firefox, not system `mullvad`.

## commands

```bash
bmullvad connect [-w]
bmullvad disconnect
bmullvad reconnect
bmullvad status [-v] [-j]
bmullvad relay get
bmullvad relay list
bmullvad relay update
bmullvad relay set location nl ams
bmullvad relay set location nl-ams-wg-004
cloak
mullvad-browser
```

`up` / `down` still work as aliases for connect / disconnect. fuzzel **Cloak** is `cloak`. there is no `mullvad-sg`.

default location if you have never set one: **Amsterdam** (`nl ams`). identity (wg private key + tunnel address) stays in `~/.config/wireguard/bmullvad.conf`; the peer is chosen from Mullvad's public relay list.

## behavior

- `connect` turns on WireGuard in `vpn-browser`; `disconnect` changes it to
  direct egress instead of shutting the namespace down. Host routes, Firefox,
  and system Mullvad stay put.
- On sfnix, `cloak` uses this namespace even in direct mode, so a toggle
  changes the route in place. An old window outside it must reopen once.
- `relay set location` writes `~/.config/bmullvad/{location,peer}` and changes
  the configured peer in place. The extension also enables the VPN when you
  choose a location.
- CDP remains `127.0.0.1:9222` on the **host** loopback even when chrome is inside `vpn-browser`. do not Funnel 9222.

## files

```text
modules/vpn-netns.nix          # netns + host:9222 forwarder + sudo helpers
home/scripts/bmullvad          # CLI
home/scripts/bmullvad-join     # launch-time join
home/scripts/cloak
home/sf.nix
~/.config/wireguard/bmullvad.conf    # account identity (PrivateKey, Address)
~/.config/bmullvad/location    # constraint
~/.config/bmullvad/peer        # resolved endpoint + pubkey
```

## verify

```bash
command -v bmullvad cloak mullvad-browser
command -v mullvad-sg && echo FAIL || echo 'mullvad-sg gone'
bmullvad status
bmullvad relay set location nl ams
bmullvad connect -w
bmullvad status -v
```

runtime proof needs a switch on sfnix. do not switch `#laptop` from sfub.
