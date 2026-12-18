{ pkgs, ... }:

let
  wgConf = "/home/sf/.config/wireguard/bmullvad.conf";
  ns = "vpn-browser";

  ctl = pkgs.writeShellScript "bmullvad-ctl" ''
    set -euo pipefail
    export PATH=${pkgs.lib.makeBinPath (with pkgs; [ coreutils util-linux iproute2 systemd ])}
    ns=${ns}
    dns=/etc/netns/$ns/resolv.conf
    direct=bm-direct0

    route_on() { [[ -n $(ip -n "$ns" -4 route show default dev "$1" 2>/dev/null) ]]; }
    mode() {
      if [[ ! -e /run/netns/$ns ]]; then echo absent
      elif route_on wg-browser; then echo vpn
      elif route_on "$direct"; then echo direct
      else echo blocked
      fi
    }
    set_dns() {
      # Existing browser mount namespaces bind the file's inode.
      printf 'nameserver %s\n' "$1" > "$dns"
    }
    use_direct() {
      [[ $(mode) != direct ]] || return 0
      ip -n "$ns" -4 route flush default dev wg-browser
      ip -n "$ns" -6 route flush default dev wg-browser
      ip -n "$ns" link set wg-browser down
      set_dns 10.0.2.3
      systemctl start vpn-netns-direct.service
      for i in {1..40}; do
        route_on "$direct" && return 0
        sleep .05
      done
      systemctl stop vpn-netns-direct.service
      echo "bmullvad: direct browser route did not come up" >&2
      return 1
    }
    use_vpn() {
      systemctl stop vpn-netns-direct.service
      # Fail closed rather than advertising VPN while a direct route exists.
      if route_on "$direct"; then
        echo "bmullvad: the direct browser route did not go away" >&2
        return 1
      fi
      set_dns 10.64.0.1
      ip -n "$ns" link set wg-browser up
      ip -n "$ns" -4 route replace default dev wg-browser
    }

    action="''${1-}"
    if [[ $action == mode ]]; then mode; exit; fi
    exec 9>/run/lock/bmullvad-mode.lock
    flock 9
    case "$action" in
      ensure)
        if [[ $(mode) == absent ]]; then
          systemctl start vpn-netns.service
          use_direct
        fi
        systemctl start vpn-netns-cdp.service
        ;;
      connect|up|reconnect)
        systemctl start vpn-netns.service
        if [[ $action == reconnect ]]; then ip -n "$ns" link set wg-browser down; fi
        use_vpn
        ;;
      disconnect|down)
        if [[ $(mode) != absent ]]; then use_direct; fi
        ;;
      *)
        echo "bmullvad-ctl: usage: ensure|connect|disconnect|reconnect|mode" >&2
        exit 2
        ;;
    esac
  '';

  nsExec = pkgs.writeShellScript "bmullvad-nsexec" ''
    set -euo pipefail
    exec ${pkgs.iproute2}/bin/ip netns exec ${ns} "$@"
  '';

  cdpConnect = pkgs.writeShellScript "bmullvad-cdp-connect" ''
    exec ${pkgs.iproute2}/bin/ip netns exec ${ns} ${pkgs.socat}/bin/socat STDIO TCP:127.0.0.1:9222,connect-timeout=1
  '';

  cdpForward = pkgs.writeShellScript "bmullvad-cdp-forward" ''
    exec ${pkgs.socat}/bin/socat TCP-LISTEN:9222,bind=127.0.0.1,reuseaddr,fork EXEC:${cdpConnect}
  '';
in
{
  # Browser-only Mullvad WireGuard. Does not touch host routing, Tailscale,
  # or system mullvad. Drive with `bmullvad connect` / `disconnect` / `relay`.
  systemd.services.vpn-netns = {
    description = "Browser-only Mullvad netns";
    after = [ "network-online.target" ];
    wants = [ "network-online.target" ];
    # Do not tear down a live browser namespace on a NixOS switch.
    restartIfChanged = false;
    stopIfChanged = false;
    path = with pkgs; [ iproute2 wireguard-tools gawk coreutils ];
    serviceConfig = {
      Type = "oneshot";
      RemainAfterExit = true;
    };
    script = ''
      NS="${ns}"
      CONF="${wgConf}"
      PEER="/home/sf/.config/bmullvad/peer"

      if [[ ! -f "$CONF" ]]; then
        echo "vpn-netns: missing $CONF" >&2
        exit 1
      fi

      PRIVKEY=$(awk '/^PrivateKey/ {sub(/^PrivateKey *= */, ""); print}' "$CONF")
      PUBKEY=$(awk '/^PublicKey/ {sub(/^PublicKey *= */, ""); print}' "$CONF")
      ENDPOINT=$(awk '/^Endpoint/ {sub(/^Endpoint *= */, ""); print}' "$CONF")
      ADDRS=$(awk '/^Address/ {sub(/^Address *= */, ""); print}' "$CONF")

      if [[ -f "$PEER" ]]; then
        PKEY=$(awk '/^PublicKey/ {sub(/^PublicKey *= */, ""); print}' "$PEER")
        PEND=$(awk '/^Endpoint/ {sub(/^Endpoint *= */, ""); print}' "$PEER")
        if [[ -n "$PKEY" && -n "$PEND" ]]; then
          PUBKEY="$PKEY"
          ENDPOINT="$PEND"
        fi
      fi
      ip netns del "$NS" 2>/dev/null || true
      ip netns add "$NS"

      ip link add wg-browser type wireguard
      ip link set wg-browser netns "$NS"

      printf '%s' "$PRIVKEY" | ip netns exec "$NS" wg set wg-browser private-key /dev/stdin
      ip netns exec "$NS" wg set wg-browser peer "$PUBKEY" \
        endpoint "$ENDPOINT" allowed-ips 0.0.0.0/0,::0/0 persistent-keepalive 25

      for addr in ''${ADDRS//,/ }; do
        ip -n "$NS" addr add "$addr" dev wg-browser
      done

      ip -n "$NS" link set lo up

      mkdir -p /etc/netns/"$NS"
      echo 'nameserver 10.64.0.1' > /etc/netns/"$NS"/resolv.conf
    '';
    preStop = ''
      ip netns del ${ns} 2>/dev/null || true
    '';
  };

  # Only alive while the user explicitly runs the browser without the VPN.
  # User-mode networking does not put a direct route on the host or expose CDP.
  systemd.services.vpn-netns-direct = {
    description = "Direct egress for the browser namespace (VPN off)";
    after = [ "vpn-netns.service" ];
    bindsTo = [ "vpn-netns.service" ];
    partOf = [ "vpn-netns.service" ];
    restartIfChanged = false;
    stopIfChanged = false;
    # slirp's sandbox detaches its old root after pivot_root. Isolate the
    # whole mount tree first so shared /dev and /sys submounts stay on host.
    serviceConfig.PrivateMounts = true;
    serviceConfig.ExecStart = "${pkgs.slirp4netns}/bin/slirp4netns --configure --disable-host-loopback --enable-sandbox --enable-seccomp --netns-type=path /run/netns/${ns} bm-direct0";
  };

  # Cloak CDP stays on the host loopback even when chrome is in vpn-browser.
  # bind 127.0.0.1 only — do not Funnel 9222.
  systemd.services.vpn-netns-cdp = {
    description = "Forward host 127.0.0.1:9222 into vpn-browser (Cloak CDP)";
    after = [ "vpn-netns.service" ];
    bindsTo = [ "vpn-netns.service" ];
    partOf = [ "vpn-netns.service" ];
    wantedBy = [ "vpn-netns.service" ];
    # A legacy browser may still own host :9222 during the one-time migration.
    startLimitIntervalSec = 0;
    serviceConfig = {
      Type = "simple";
      Restart = "always";
      RestartSec = "5s";
      ExecStart = cdpForward;
    };
  };

  environment.etc."bmullvad/ctl" = {
    source = ctl;
    mode = "0755";
  };
  environment.etc."bmullvad/nsexec" = {
    source = nsExec;
    mode = "0755";
  };

  security.sudo.extraRules = [
    {
      users = [ "sf" ];
      commands = [
        { command = "${ctl}"; options = [ "NOPASSWD" ]; }
        { command = "${nsExec}"; options = [ "NOPASSWD" ]; }
        { command = "/etc/bmullvad/ctl"; options = [ "NOPASSWD" ]; }
        { command = "/etc/bmullvad/nsexec"; options = [ "NOPASSWD" ]; }
      ];
    }
  ];
}
