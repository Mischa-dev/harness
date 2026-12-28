# `nixosModules.default`: harnesses that a NixOS machine keeps running. docs/install.md says how it is used, nix/test.nix tries it in a machine.
self: { config, lib, pkgs, utils, ... }:
let
  inherit (lib) mkOption mkEnableOption types;
  cfg = config.services.harness;
  # Never a path of Nix, because that would be copied into the store, where everybody and every agent can read it.
  secret = types.addCheck types.str (p: lib.hasPrefix "/" p && !(lib.hasPrefix builtins.storeDir p)) // { description = "whole path of a file outside of the store, as text"; };
  oneLine = types.addCheck types.str (s: s != "" && !(lib.hasInfix "\n" s)) // { description = "one line of text"; };

  agent = types.submodule {
    options = {
      source = mkOption { type = types.strMatching "(https|ssh|file)://[^[:space:]]+"; example = "https://github.com/someone/agents//news"; description = "The repository, and after `//` the folder of the definition in it."; };
      revision = mkOption { type = types.strMatching "[0-9a-f]{40}([0-9a-f]{24})?"; description = "The whole name of the commit. A tag or a branch would be something else tomorrow."; };
      give = mkOption { type = types.listOf (types.addCheck oneLine (s: s != "all")); default = [ ]; example = [ "run python3" "part shelf" ]; description = "What it gets of all that it asks for, each by its name as `harness agent plan` shows it. What you take out here is taken away again."; };
      settings = mkOption { type = types.nullOr types.lines; default = null; description = "Your own lines for it, as in `agents/NAME/settings`. They win over the definition."; };
    };
  };

  route = types.submodule {
    options = {
      upstream = mkOption { type = oneLine; example = "https://api.anthropic.com"; description = "Where it leads."; };
      header = mkOption { type = oneLine; default = "Authorization: Bearer"; example = "x-api-key"; description = "The header that the key goes into."; };
      key = mkOption { type = secret; example = "/run/secrets/anthropic"; description = "The file with the key. systemd reads it as root and hands it to the broker. It is never copied."; };
      more = mkOption { type = types.lines; default = ""; example = "header anthropic-version: 2023-06-01"; description = "More lines for this route, as in `broker.settings`."; };
    };
  };

  home = types.submodule {
    options = {
      settings = mkOption { type = types.nullOr types.lines; default = null; description = "The `settings` of the home: the models, and more (docs/settings.md). Never a key. Without it, the home is what you make with `harness-NAME init`, and nothing starts before that."; };
      routes = mkOption { type = types.attrsOf route; default = { }; description = "The ways out of the machine that need a key, each by the name that the settings have for it. Only together with `settings`."; };
      credentials = mkOption { type = types.attrsOf secret; default = { }; description = "Other files that are secret. In `settings` each is `/run/credentials/harness-NAME.service/CREDENTIAL`."; };
      agents = mkOption { type = types.attrsOf agent; default = { }; description = "Agents that are defined in Git. One that you take out here stays, with all it knows, until `harness-NAME agent remove`."; };
      channels = mkOption { type = types.listOf (types.enum [ "telegram" "webhook" ]); default = [ ]; description = "Ways to reach the agents, each a service of its own. It starts once it is set up, as with `harness-NAME phone`."; };
      programs = mkOption { type = types.listOf types.package; default = [ ]; example = lib.literalExpression "[ pkgs.nodejs pkgs.ripgrep ]"; description = "Programs that are found by their name here, so that an agent with `run node` can start them. Python, Git and a shell are always there."; };
      environment = mkOption { type = types.attrsOf types.str; default = { }; example = { HTTPS_PROXY = "http://proxy.example.com:3128"; }; description = "More for its environment. Never a key."; };
      backup = {
        enable = mkOption { type = types.bool; default = true; description = "Before other programs than last time are started: a backup of all that the agents know, into `backups/`. Without one they don't start."; };
        withFiles = mkOption { type = types.bool; default = false; description = "With the files that the agents work on, which can be large."; };
        keep = mkOption { type = types.ints.positive; default = 5; description = "How many of these stay."; };
      };
    };
  };

  root = "/var/lib/harness";
  unit = name: "harness-${name}";
  package = cfg.package;
  programs = "${package}/share/harness/bin";
  tools = h: h.programs ++ [ package pkgs.python3 pkgs.bash pkgs.coreutils pkgs.gnugrep pkgs.gitMinimal pkgs.bubblewrap pkgs.util-linux ];

  settingsOf = h: pkgs.writeText "settings" ("bwrap ${pkgs.bubblewrap}/bin/bwrap\n" + h.settings);
  brokerOf = name: h: pkgs.writeText "broker.settings" (lib.concatStringsSep "\n" ([ "socket broker.sock" ] ++ lib.mapAttrsToList (r: v: ''

    route ${r}
    upstream ${v.upstream}
    key_header ${v.header}
    key_file /run/credentials/${unit name}.service/${r}
    ${v.more}'') h.routes) + "\n");

  # Puts a file of this configuration into a home. What somebody changed there by hand is kept beside it, and never lost.
  place = ''
    place() {
      local from=$1 to=$2 was=.placed/''${2//\//_}
      if [ -e "$to" ] && ! cmp -s "$from" "$to" && ! cmp -s "$was" "$to"; then
        cp --backup=numbered -- "$to" "$to.yours"; echo "$PWD/$to was changed by hand. It is $to.yours now, and the one of the configuration is in its place." >&2
      fi
      mkdir -p .placed; install -m 600 -- "$from" "$to.new"; mv -T -- "$to.new" "$to"; install -m 600 -- "$from" "$was"
    }
  '';

  prepare = name: h: pkgs.writeShellScript "harness-${name}-prepare" ''
    set -euo pipefail
    umask 077
    cd ${root}/${name}
    mkdir -p home/agents backups
    # One that somebody started by hand makes room, as for `harness service`. A socket that a crash left would look like one that answers.
    if [ -S home/harness.sock ]; then HARNESS_HOME=$PWD/home ${package}/bin/harness stop > /dev/null 2>&1 || true; rm -f home/harness.sock; fi
    ${lib.optionalString h.backup.enable ''
      # The programs of last time are here as long as nobody cleaned the store. Nobody knows better what they wrote.
      last=$(cat programs 2>/dev/null || true)
      if [ -n "$last" ] && [ "$last" != ${package} ] && [ -d home/store ]; then
        with=$last; [ -x "$with/bin/harness" ] || with=${package}
        to=backups/before-$(date -u +%Y%m%d-%H%M%S)-$(basename ${package} | cut -c1-8).tar
        echo "Other programs than last time. First a backup: ${root}/${name}/$to"
        HARNESS_HOME=${root}/${name}/home "$with/bin/harness" backup "$to" ${lib.optionalString h.backup.withFiles "--with-files"}
        ls -1 backups | grep '^before-.*\.tar$' | sort | head -n -${toString h.backup.keep} | while read -r old; do rm -- "backups/$old"; done
      fi
    ''}
    printf %s ${package} > programs.new; mv programs.new programs
    ${lib.optionalString (h.settings != null) ''
      ${place}
      cd home
      place ${settingsOf h} settings
      place ${brokerOf name h} broker.settings
    ''}
  '';

  # Whoever writes down a whole commit and each thing that they give has read what they get, so `--yes` is allowed.
  agentsOf = name: h: pkgs.writeShellScript "harness-${name}-agents" ''
    set -uo pipefail
    umask 077
    export HARNESS_HOME=${root}/${name}/home
    cd "$HARNESS_HOME"
    mkdir -p .placed
    ${place}
    bad=0
    ${lib.concatStrings (lib.mapAttrsToList (a: d: let
      gives = pkgs.writeText "given" (lib.concatMapStrings (g: g + "\n") d.give);
    in ''
      # First what was given by this configuration before and isn't in it any more. So that is gone also if the source can't be reached now, and
      # nothing new begins with it. What couldn't be taken away stays on the list, and is tried again the next time.
      left=
      if [ -e .placed/given_${a} ] && [ -e agents/${a}/from ]; then
        while IFS= read -r had <&3; do
          if grep -qxF -- "$had" ${gives}; then continue; fi
          said=$(harness agent take ${a} "$had" --yes < /dev/null 2>&1) || case $said in *"so there is nothing to take away"*) ;; *) left+=$had$'\n'; bad=1 ;; esac
          printf '%s\n' "$said"
        done 3< .placed/given_${a}
      fi
      if harness agent install ${lib.escapeShellArg "${d.source} at ${d.revision}"} --as ${a} ${lib.concatMapStringsSep " " (g: "--give ${lib.escapeShellArg g}") d.give} --yes; then
        { cat ${gives}; printf %s "$left"; } > .placed/given_${a}.new; mv .placed/given_${a}.new .placed/given_${a}
        ${lib.optionalString (d.settings != null) "place ${pkgs.writeText "settings" d.settings} agents/${a}/settings"}
      else echo "${a} stays as it was." >&2; bad=1; fi
    '') h.agents)}
    exit $bad
  '';

  # What a service of a user doesn't have, and one of the machine can. Agents run programs in a sandbox of their own, and what is left out
  # here is what the kernel then wouldn't let them make. docs/install.md has the list.
  walls = {
    ProtectSystem = "strict"; ProtectHome = true; PrivateTmp = true; PrivateDevices = true; PrivateMounts = true;
    NoNewPrivileges = true; CapabilityBoundingSet = ""; AmbientCapabilities = "";
    ProtectControlGroups = true; ProtectKernelModules = true; ProtectClock = true;
    LockPersonality = true; RestrictRealtime = true; RestrictSUIDSGID = true; RemoveIPC = true;
    RestrictAddressFamilies = [ "AF_UNIX" "AF_INET" "AF_INET6" "AF_NETLINK" ];
    RestrictNamespaces = "user mnt pid net ipc uts cgroup";
    SystemCallArchitectures = "native"; SystemCallFilter = [ "@system-service" "@mount" "~@clock @cpu-emulation @debug @module @obsolete @raw-io @reboot @swap" ]; SystemCallErrorNumber = "EPERM";
    UMask = "0077";
  };

  common = name: h: {
    environment = { HARNESS_HOME = "${root}/${name}/home"; HOME = "${root}/${name}"; } // h.environment;
    path = tools h;
    serviceConfig = walls // {
      User = cfg.user; Group = cfg.group;
      # A directory for its state stays when the service goes.
      StateDirectory = "harness/${name}"; StateDirectoryMode = "0700"; WorkingDirectory = "${root}/${name}";
    };
  };

  # `harness service` writes the same: how it is started and ended, how it comes back, and that one program that takes too much memory ends alone.
  main = name: h: lib.nameValuePair (unit name) (lib.recursiveUpdate (common name h) {
    description = "Agents that live in ${root}/${name}";
    wantedBy = [ "multi-user.target" ]; after = [ "network-online.target" ]; wants = [ "network-online.target" ];
    unitConfig = { StartLimitIntervalSec = 300; StartLimitBurst = 5; };
    serviceConfig = {
      ExecCondition = lib.optional (h.settings == null) "${pkgs.runtimeShell} -c 'test -e ${root}/${name}/home/settings'";
      ExecStartPre = "${prepare name h}"; ExecStartPost = "${ready name}";
      ExecStart = "${package}/bin/harness start"; ExecStop = "${package}/bin/harness stop";
      Restart = "on-failure"; RestartSec = 10; OOMPolicy = "continue"; TimeoutStartSec = "30min";
      LoadCredential = lib.mapAttrsToList (n: v: "${n}:${v.key}") h.routes ++ lib.mapAttrsToList (n: v: "${n}:${v}") h.credentials;
    };
  });

  agents = name: h: lib.nameValuePair "${unit name}-agents" (lib.recursiveUpdate (common name h) {
    description = "Agents from Git for ${root}/${name}";
    wantedBy = [ "multi-user.target" ]; after = [ "${unit name}.service" "network-online.target" ]; wants = [ "network-online.target" ]; requires = [ "${unit name}.service" ];
    serviceConfig = { Type = "oneshot"; RemainAfterExit = true; ExecStart = "${agentsOf name h}"; };
  });

  channel = name: h: c: lib.nameValuePair "${unit name}-${c}" (lib.recursiveUpdate (common name h) {
    description = "Agents of ${root}/${name}, reached through ${c}";
    wantedBy = [ "multi-user.target" ]; after = [ "${unit name}.service" ]; wants = [ "${unit name}.service" ];
    unitConfig.ConditionPathExists = "${root}/${name}/home/channels/${c}/settings";
    serviceConfig = { ExecStart = "${programs}/${c}"; Restart = "on-failure"; RestartSec = 10; };
  });

  # Whoever asks before this is over would start one of their own, outside of the service.
  ready = name: pkgs.writeShellScript "harness-${name}-ready" ''
    for _ in $(seq 600); do [ -S ${root}/${name}/home/harness.sock ] && exit 0; kill -0 "$MAINPID" || exit 1; sleep 0.1; done; exit 1
  '';

  within = name: h: pkgs.writeShellScript "harness-${name}-within" ''
    case "''${1:-}" in init | check | doctor | help | health | backup | restore | agent | model | key | set | stop) ;; *)
      if [ -e "$HARNESS_HOME/settings" ]; then
        while state=$(${config.systemd.package}/bin/systemctl is-active ${unit name}.service); [ "$state" = activating ]; do sleep 0.2; done
        [ "$state" = active ] || { echo "${unit name}.service isn't running, and this would start another one outside of it. First: systemctl start ${unit name}" >&2; exit 1; }
      fi ;;
    esac
    exec ${package}/bin/harness "$@"
  '';

  # `harness-NAME status` and everything else, as the user that the home belongs to.
  command = name: h: pkgs.writeShellScriptBin (unit name) ''
    as=(${pkgs.util-linux}/bin/runuser -u ${cfg.user} --); [ "$(id -u)" = 0 ] || as=(/run/wrappers/bin/sudo -u ${cfg.user} --)
    [ "$(id -un)" != ${cfg.user} ] || as=()
    exec "''${as[@]}" ${pkgs.coreutils}/bin/env HARNESS_HOME=${root}/${name}/home HOME=${root}/${name} PATH=${lib.makeBinPath (tools h)}:/run/current-system/sw/bin ${lib.concatStringsSep " " (lib.mapAttrsToList (k: v: lib.escapeShellArg "${k}=${v}") h.environment)} ${within name h} "$@"
  '';
in {
  options.services.harness = {
    enable = mkEnableOption "agents that live on this machine";
    profile = mkOption { type = types.enum [ "minimal" "developer" "personal" "server" "complete" ]; default = "server"; description = "Which programs. docs/install.md says what is in each."; };
    package = mkOption { type = types.package; default = self.packages.${pkgs.stdenv.hostPlatform.system}.${cfg.profile}; defaultText = lib.literalMD "the one of `profile`"; description = "Other programs than those of a profile."; };
    user = mkOption { type = types.str; default = "harness"; description = "Whom the homes belong to. It is made if it has this name."; };
    group = mkOption { type = types.str; default = "harness"; description = "The group of that user."; };
    homes = mkOption { type = types.attrsOf home; default = { }; example = { main = { }; }; description = "The harnesses, each with agents, keys and a service of its own, in `${root}/NAME`. Taking one out here stops it and deletes nothing."; };
  };

  config = lib.mkIf cfg.enable {
    assertions = lib.concatLists (lib.mapAttrsToList (name: h: [
      { assertion = builtins.match "[a-z0-9][a-z0-9-]{0,30}" name != null; message = "services.harness.homes.${name}: a name has small letters, digits and -."; }
      { assertion = builtins.match ".*-(agents|telegram|webhook)" name == null; message = "services.harness.homes.${name}: another home's agents or channels would have a service with this name."; }
      { assertion = h.settings != null || h.routes == { }; message = "services.harness.homes.${name}: `routes` only count together with `settings`."; }
      { assertion = lib.all (n: builtins.match "[A-Za-z0-9_-]+" n != null) (lib.attrNames (h.routes // h.credentials // h.agents)); message = "services.harness.homes.${name}: names of routes, credentials and agents have letters, digits, - and _."; }
      { assertion = lib.intersectLists (lib.attrNames h.routes) (lib.attrNames h.credentials) == [ ]; message = "services.harness.homes.${name}: a route and a credential have the same name."; }
    ]) cfg.homes);
    users.users = lib.mkIf (cfg.user == "harness") { harness = { isSystemUser = true; group = cfg.group; home = root; description = "Agents"; }; };
    users.groups = lib.mkIf (cfg.group == "harness") { harness = { }; };
    # The sandbox of an agent's programs looks in /run/current-system/sw/bin.
    environment.systemPackages = lib.mapAttrsToList command cfg.homes ++ [ pkgs.bubblewrap pkgs.python3 pkgs.gitMinimal pkgs.util-linux ] ++ lib.concatMap (h: h.programs) (lib.attrValues cfg.homes);
    systemd.services = lib.mkMerge (lib.mapAttrsToList (name: h: lib.listToAttrs ([ (main name h) ] ++ lib.optional (h.agents != { }) (agents name h) ++ map (channel name h) h.channels)) cfg.homes);
  };
}
