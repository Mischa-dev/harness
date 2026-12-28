{
  description = "The teammate runtime in Blood, with the compiler pinned";

  inputs.nixpkgs.url = "https://releases.nixos.org/nixos/25.11/nixos-25.11.12484.b6018f87da91/nixexprs.tar.xz";

  # The compiler's own source, for its standard library and the two packages used from it.
  inputs.source = { url = "https://github.com/anomalyco/blood/archive/refs/tags/v0.0.24.tar.gz"; flake = false; };

  outputs = { self, nixpkgs, source }:
    let
      # The hashes are from the release's own SHA256SUMS.txt.
      version = "0.0.24";
      hosts = {
        x86_64-linux = { name = "linux-x86_64"; sha256 = "e17a873659d8efbc8b772a50fdfda5d4caa34918f03d69b7bbc519028aceda94"; };
        aarch64-linux = { name = "linux-arm64"; sha256 = "668b100fa33ad18a6ecd06977bf758c0c24eccdcdf2ea8f813d37d83c7f483d9"; };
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
      # All programs, as they are shipped. The broker loads OpenSSL when it first needs it.
      programs = pkgs: host: pkgs.stdenv.mkDerivation {
        pname = "harness-programs";
        version = "0.1.0";
        # What the programs aren't made of can change without building them again.
        src = nixpkgs.lib.cleanSourceWith { src = self; filter = path: _: !(builtins.elem (nixpkgs.lib.removePrefix "${self}/" path) [ "docs" "packs" "parity" "checks" "nix" "consumers" "profiles" "profile" "README.md" "flake.nix" "flake.lock" ]); };
        nativeBuildInputs = [ (compiler pkgs host) ];
        SMALL_CC = (native pkgs).BLOOD_CC;
        dontStrip = true;
        dontFixup = true;
        buildPhase = ''
          export HOME=$(mktemp -d)
          # There is no network here. So the packages come from the source above, with the receipts
          # that `blood pkg fetch` writes once it has seen that they are what the lock file says.
          cache=$HOME/.cache/blood/v1/pkgs
          mkdir -p $cache
          sed -n 's/.*hash: "blake3:\(.*\)"/\1/p; s/.*path: "\(.*\)"/\1/p' package.lock | while read hash && read path; do
            cp -r ${source}/$path $cache/$hash
          done
          receipt() { printf %s "$2''${3:+
$3
}" > $cache/.$1-$2; }
          receipt git 09a44578872f33f7e08854f9d5ab7cd381a510751284b8d2c04fbfe71fb07338
          receipt tag e14dfccc5ce0aaece0434a04136e4148cbd22fecb8d676de53663ef70358f15c
          receipt git a94bd99b4cd54b1ea552119f204d56d1bfd6cc5b2d1759221276a83bca81f226
          receipt ws deb9151d4d41dbc633c00c72b9f18d0fa99ff26d7335dd8a6899dc41004f6110 pkg/time
          receipt ws 859f48643ea970956f72fa173f0a3c315562891f3c8f91442e17b94347fb249c pkg/verify
          make small
        '';
        installPhase = "mkdir -p $out && cp -r bin/. $out";
      };
      # A profile, with the same files as in its archive (profiles/archive.py), and what it uses of the system beside it.
      profile = pkgs: host: name: pkgs.runCommand "harness-${name}" { nativeBuildInputs = [ pkgs.python3 pkgs.makeWrapper pkgs.patchelf ]; meta.mainProgram = "harness"; } ''
        cp -r ${programs pkgs host} programs && chmod -R u+w programs
        # The broker is started with an environment of its own, so it has to know by itself where OpenSSL is.
        patchelf --add-rpath ${pkgs.lib.makeLibraryPath [ pkgs.openssl ]} programs/broker
        BLOOD_HOME=${compiler pkgs host}/toolchain python3 -B ${self}/profiles/archive.py ${name} --bin programs --platform ${host.name} --folder $out/share/harness
        mkdir $out/bin
        for p in harness profile; do
          at=$out/share/harness/$p; [ $p = profile ] || at=$out/share/harness/bin/$p
          [ ! -e $at ] || makeWrapper $at $out/bin/$p \
            --prefix PATH : ${pkgs.lib.makeBinPath [ pkgs.bubblewrap pkgs.curl pkgs.poppler-utils pkgs.python3 ]}
        done
        [ ! -e $out/share/harness/bin/libharness.so ] || { mkdir $out/lib $out/include; ln -s $out/share/harness/bin/libharness.so $out/lib/; ln -s $out/share/harness/bin/harness.h $out/include/; }
      '';
      profiles = [ "minimal" "developer" "personal" "server" "embedded" "complete" ];
    in {
      # `nix build ./blood#personal`. Without a name it is all of it.
      packages = each (pkgs: host: nixpkgs.lib.genAttrs profiles (profile pkgs host) // { blood = compiler pkgs host; programs = programs pkgs host; default = profile pkgs host "complete"; });
      # `services.harness` for a machine with NixOS. docs/install.md
      nixosModules.default = import ./nix/module.nix self;
      # `nix flake check ./blood` builds the programs and has a whole machine live with them.
      checks = each (pkgs: host: { refuses = import ./nix/refuses.nix { inherit pkgs nixpkgs; module = self.nixosModules.default; }; nixos = import ./nix/test.nix { inherit pkgs; module = self.nixosModules.default; package = self.packages.${pkgs.stdenv.hostPlatform.system}.server; }; });
      # `nix develop ./blood`: all it takes to build, test and measure.
      devShells = each (pkgs: host: {
        default = pkgs.mkShell { SMALL_CC = (native pkgs).BLOOD_CC; packages = [ (compiler pkgs host) pkgs.bubblewrap pkgs.poppler-utils pkgs.openssl pkgs.curl pkgs.python3 pkgs.gnumake pkgs.nodejs ]; };
        # `nix develop ./blood#proofs -c make proofs`. Lean, in the version of proofs/get-tools.sh, is in no other shell.
        proofs = pkgs.mkShell { SMALL_CC = (native pkgs).BLOOD_CC; packages = [ (compiler pkgs host) pkgs.python3 pkgs.gnumake pkgs.lean4 ]; };
      });
    };
}
