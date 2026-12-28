# What the module has to refuse, before anything is built: `nix build ./blood#checks.x86_64-linux.refuses`. It takes a few seconds and no programs.
{ pkgs, nixpkgs, module }:
let
  machine = harness: (nixpkgs.lib.nixosSystem {
    system = pkgs.stdenv.hostPlatform.system;
    modules = [ module { boot.isContainer = true; system.stateVersion = "25.11"; services.harness = { enable = true; package = pkgs.hello; } // harness; } ];
  }).config;
  works = c: (builtins.tryEval (builtins.deepSeq (map (n: c.systemd.units.${n}.text) (builtins.filter (nixpkgs.lib.hasPrefix "harness-") (builtins.attrNames c.systemd.units))) c.system.build.toplevel.drvPath)).success;
  revision = "1d9a454f4eb7369c395f7b7f6c60672e63b29c37";
  route = key: { homes.main = { settings = "x"; routes.main = { upstream = "https://example.com"; inherit key; }; }; };
  from = more: { homes.main.agents.news = { source = "https://example.com/agents//news"; inherit revision; } // more; };
  right = { "a key as a path in text" = route "/run/secrets/x"; "an agent at a commit" = from { give = [ "run python3" ]; }; "a home that is set up by hand" = { homes.main = { }; }; };
  wrong = {
    "a key in the store" = route "${builtins.storeDir}/x"; "a key that Nix would copy there" = route ./refuses.nix; "a key itself" = route "k-123";
    "an agent at a tag" = from { revision = "v1"; }; "all that an agent asks for" = from { give = [ "all" ]; }; "a source without its kind" = from { source = "../agents/news"; };
    "routes that nothing would read" = { homes.main.routes.main = { upstream = "https://example.com"; key = "/run/x"; }; }; "a name with a slash" = { homes."a/b" = { }; }; "a name that a service of another home has" = { homes.main-agents = { }; };
  };
  mistakes = nixpkgs.lib.attrNames (nixpkgs.lib.filterAttrs (_: h: !(works (machine h))) right) ++ map (n: "not refused: " + n) (nixpkgs.lib.attrNames (nixpkgs.lib.filterAttrs (_: h: works (machine h)) wrong));
in assert nixpkgs.lib.assertMsg (mistakes == [ ]) (nixpkgs.lib.concatStringsSep "\n" mistakes); pkgs.runCommand "harness-refuses" { } "echo ${toString (builtins.length (builtins.attrNames wrong))} refused > $out"
