{
  description = "The teammate runtime in Blood, with the compiler pinned";

  inputs.nixpkgs.url = "https://releases.nixos.org/nixos/25.11/nixos-25.11.12484.b6018f87da91/nixexprs.tar.xz";

  # The compiler's own source, for its standard library and the two packages used from it.
  inputs.source = { url = "https://github.com/anomalyco/blood/archive/refs/tags/v0.0.19.tar.gz"; flake = false; };

  outputs = { self, nixpkgs, source }:
    let
      # The hashes are from the release's own SHA256SUMS.txt.
      version = "0.0.19";
      hosts = {
        x86_64-linux = { name = "linux-x86_64"; sha256 = "1ed9c1a22f26a5de04901a0cd2ac4e5dc86fc74dc1151231d30cc01f88a1b9c8"; };
        aarch64-linux = { name = "linux-arm64"; sha256 = "248d179c4d42c238a05ab8508b5de2c9ee32782290532274e8056393e46d1e90"; };
      };
      each = f: nixpkgs.lib.mapAttrs (system: host: f nixpkgs.legacyPackages.${system} host) hosts;
      # Blood finds these in fixed places on other systems.
      native = pkgs: {
        BLOOD_LIBLLVM = "${pkgs.lib.getLib pkgs.llvmPackages_20.llvm}/lib/libLLVM.so";
        BLOOD_CC = "${pkgs.llvmPackages_20.clang}/bin/clang";
      };
      compiler = pkgs: host: pkgs.stdenv.mkDerivation ({
        pname = "blood";
        inherit version;
        src = pkgs.fetchurl {
          url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-${host.name}.tar.gz";
          inherit (host) sha256;
        };
        nativeBuildInputs = [ pkgs.autoPatchelfHook pkgs.makeWrapper pkgs.llvmPackages_20.lld ];
        dontStrip = true;
        unpackPhase = "mkdir toolchain && tar xzf $src -C toolchain";
        # Making it run on NixOS changes the program, and it takes its standard library only from
        # itself. So it builds that once more, from its source.
        installPhase = ''
          mkdir -p $out/bin $out/toolchain
          cp -r toolchain/. $out/toolchain
          autoPatchelf $out/toolchain
          rm -rf $out/toolchain/std-store && mkdir $out/toolchain/std-store
          export HOME=$(mktemp -d)
          cp -r ${source} source && chmod -R u+w source
          (cd source && $out/toolchain/blood build --std-store $out/toolchain/std-store)
          makeWrapper $out/toolchain/blood $out/bin/blood --prefix PATH : ${pkgs.lib.makeBinPath [ pkgs.llvmPackages_20.lld pkgs.git ]} \
            --set-default BLOOD_LIBLLVM $BLOOD_LIBLLVM --set-default BLOOD_CC $BLOOD_CC
        '';
        dontAutoPatchelf = true;
      } // native pkgs);
      # Everything as it is shipped. The broker loads OpenSSL when it first needs it.
      harness = pkgs: host: pkgs.stdenv.mkDerivation {
        pname = "harness";
        version = "0.1.0";
        src = self;
        nativeBuildInputs = [ (compiler pkgs host) pkgs.makeWrapper ];
        SMALL_CC = (native pkgs).BLOOD_CC;
        dontStrip = true;
        buildPhase = ''
          export HOME=$(mktemp -d)
          # There is no network here. So the packages come from the source above, with the receipts
          # that `blood pkg fetch` writes once it has seen that they are what the lock file says.
          cache=$HOME/.cache/blood/pkgs
          mkdir -p $cache
          sed -n 's/.*hash: "blake3:\(.*\)"/\1/p; s/.*path: "\(.*\)"/\1/p' package.lock | while read hash && read path; do
            cp -r ${source}/$path $cache/$hash
          done
          receipt() { printf %s "$2''${3:+
$3
}" > $cache/.$1-$2; }
          receipt git 11f00c884cc67a02660a138b83205d0f4dd92639240ab4898b2e415f597726c9
          receipt tag fca09f5967b50691e4b34dedaf3448047e6bebcf7e7542733ddf1b1fb2bdfcc3
          receipt git 1a64657d7aabf9b2ada7c9b514932675617fa1c1bd2de42d2f7f39ae5aa528e1
          receipt ws 1bacd6aacd6ec6a5175dec62265ae4fce700e030b23928df9e9a8381f0c6eed0 pkg/time
          receipt ws 2d36594cb8b974e3feb6937d39477b8c21528f701884757dbb81bb9fb81a8955 pkg/verify
          make small
        '';
        installPhase = ''
          install -Dt $out/libexec bin/harness bin/harness-part bin/harness-keep bin/harness-shelf bin/harness-prove bin/broker bin/chat bin/web bin/tiny bin/exam
          cp -r bin/sdk $out/libexec/sdk
          install -Dt $out/lib bin/libharness.so
          install -Dm644 -t $out/include bin/harness.h
          makeWrapper $out/libexec/harness $out/bin/harness \
            --prefix PATH : ${pkgs.lib.makeBinPath [ pkgs.bubblewrap pkgs.curl pkgs.poppler-utils ]} \
            --prefix LD_LIBRARY_PATH : ${pkgs.lib.makeLibraryPath [ pkgs.openssl ]}
          ln -s $out/libexec/{tiny,exam} $out/bin/
        '';
        meta.mainProgram = "harness";
      };
    in {
      packages = each (pkgs: host: { blood = compiler pkgs host; default = harness pkgs host; });
      # `nix develop ./blood`: all it takes to build, test and measure.
      devShells = each (pkgs: host: {
        default = pkgs.mkShell { SMALL_CC = (native pkgs).BLOOD_CC; packages = [ (compiler pkgs host) pkgs.bubblewrap pkgs.poppler-utils pkgs.openssl pkgs.curl pkgs.python3 pkgs.gnumake pkgs.nodejs ]; };
        # `nix develop ./blood#proofs -c make proofs`. Lean, in the version of proofs/get-tools.sh, is in no other shell.
        proofs = pkgs.mkShell { SMALL_CC = (native pkgs).BLOOD_CC; packages = [ (compiler pkgs host) pkgs.python3 pkgs.gnumake pkgs.lean4 ]; };
      });
    };
}
