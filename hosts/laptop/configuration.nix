{ pkgs, ... }:

{
  imports = [
    ./hardware-configuration.nix
    ./bluetooth.nix
    ./keyboard.nix
    ./lid.nix
    ./mullvad.nix
    ../../modules/common.nix
  ];

  # Native 3D viewport and Eevee previews; heavy Cycles rendering stays on sfub.
  environment.systemPackages = [ pkgs.blender ];

  programs.steam.enable = true;

  networking.hostName = "sfnix";

  # Firefox release leaves WebGPU off on Linux; RADV on this laptop supports it.
  programs.firefox.policies.Preferences."dom.webgpu.enabled" = {
    Value = true;
    Status = "default";
  };

  system.stateVersion = "26.05";
}
