{ lib, rustPlatform, fetchurl, llvmPackages, esbuild, makeDesktopItem, copyDesktopItems
, firefox, blender, bubblewrap, coreutils }:
let
  three = fetchurl {
    url = "https://registry.npmjs.org/three/-/three-0.187.0.tgz";
    hash = "sha256-/1QIMt7Qz+kZdk0ko9iPPioF8jMD+HZCPk+JOEHpByg=";
  };
in rustPlatform.buildRustPackage {
  pname = "blend-view";
  version = "0.1.0";
  src = ./.;
  cargoLock.lockFile = ./Cargo.lock;
  nativeBuildInputs = [ llvmPackages.lld esbuild copyDesktopItems ];
  BLENDER = lib.getExe blender;
  FIREFOX = lib.getExe firefox;
  BWRAP = lib.getExe bubblewrap;
  TIMEOUT = lib.getExe' coreutils "timeout";
  preBuild = ''
    mkdir -p node_modules/three
    tar xzf ${three} --strip-components=1 -C node_modules/three
    esbuild app.js --bundle --format=esm --minify --target=firefox128 --outfile=viewer.js
    rustc --edition 2021 --target wasm32-unknown-unknown -C linker=wasm-ld \
      --crate-type cdylib -C opt-level=3 -C lto -C panic=abort -C strip=symbols view.rs -o view.wasm
  '';
  preCheck = ''
    rustc --edition 2021 --test view.rs -o view-tests
    ./view-tests
  '';
  postInstall = ''
    install -Dm644 node_modules/three/LICENSE "$out/share/doc/blend-view/three-LICENSE"
    install -Dm644 icon.svg "$out/share/icons/hicolor/scalable/apps/blend-view.svg"
  '';
  desktopItems = [ (makeDesktopItem {
    name = "blend-view";
    desktopName = "Blend View";
    genericName = "Blender scene viewer";
    comment = "Inspect Blender scenes and animations in Firefox";
    exec = "blend-view %f";
    icon = "blend-view";
    categories = [ "Graphics" "Viewer" "3DGraphics" ];
    mimeTypes = [ "application/x-blender" "model/gltf-binary" ];
    keywords = [ "Blender" "Firefox" "GLB" "Animation" ];
  }) ];
  meta.mainProgram = "blend-view";
}
