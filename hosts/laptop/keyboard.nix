{ pkgs, ... }:

let
  peek = "${pkgs.python3}/bin/python3 ${./cosmic-caps-peek.py}";
  keyboard = "/dev/input/kmonad-internal-peek";
  fifo = "/run/cosmic-caps-peek.fifo";
in

{
  # Caps is the main modifier on this machine:
  # - hold / single press: Super/Meta
  # - quick double tap: real Caps Lock
  # This mirrors the old Ubuntu desktop kmonad setup, but targets the laptop's
  # internal keyboard directly and works under Wayland/Hyprland.
  services.kmonad = {
    enable = true;

    keyboards.internal = {
      device = "/dev/input/by-path/platform-i8042-serio-0-event-kbd";

      defcfg = {
        enable = true;
        fallthrough = true;
      };

      config = ''
        (defsrc
          caps
        )

        (defalias
          capdance (multi-tap 300 lmet caps)
          ;; Emit a private gesture marker until Caps is released or becomes a chord.
          cappeek (around-only unknown @capdance)
        )

        (deflayer base
          @cappeek
        )
      '';
    };
  };

  services.udev.extraRules = ''
    SUBSYSTEM=="input", KERNEL=="event[0-9]*", ATTRS{name}=="kmonad-internal", SYMLINK+="input/kmonad-internal-peek"
  '';

  systemd.tmpfiles.rules = [ "p ${fifo} 0620 sf input -" ];

  systemd.paths.cosmic-caps-peek-input = {
    wantedBy = [ "multi-user.target" ];
    pathConfig.PathExists = keyboard;
  };

  # Keep raw keyboard access out of the desktop user session. Only Caps marker
  # edges cross the FIFO, never the rest of the keyboard stream.
  systemd.services.cosmic-caps-peek-input = {
    after = [ "kmonad-internal.service" "systemd-tmpfiles-setup.service" ];
    bindsTo = [ "kmonad-internal.service" ];
    serviceConfig = {
      ExecStart = "${peek} input ${keyboard} ${fifo}";
      DynamicUser = true;
      SupplementaryGroups = [ "input" ];
      DevicePolicy = "closed";
      DeviceAllow = [ "${keyboard} r" ];
      ProtectHome = true;
      ProtectSystem = "strict";
      ReadWritePaths = [ fifo ];
      NoNewPrivileges = true;
      RestrictAddressFamilies = "none";
    };
  };

  systemd.user.services.cosmic-caps-peek = {
    wantedBy = [ "cosmic-session.target" ];
    partOf = [ "cosmic-session.target" ];
    unitConfig.ConditionUser = "sf";
    serviceConfig = {
      ExecStart = "${peek} session ${fifo} ${pkgs.systemd}/bin/busctl";
      Restart = "on-failure";
    };
  };
}
