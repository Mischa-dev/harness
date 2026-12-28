# A machine with the module: two homes, an agent from Git, a pretend model, an upgrade, and the end of it. `package` is what is tried.
{ pkgs, module, package }:
let
  # The same words at the same time are the same commit, everywhere.
  repo = pkgs.runCommand "repo" { nativeBuildInputs = [ pkgs.gitMinimal ]; } ''
    export HOME=$PWD GIT_AUTHOR_NAME=x GIT_AUTHOR_EMAIL=x@example.com GIT_COMMITTER_NAME=x GIT_COMMITTER_EMAIL=x@example.com GIT_AUTHOR_DATE="1700000000 +0000" GIT_COMMITTER_DATE="1700000000 +0000"
    git init -q -b main $out && cd $out && mkdir news
    write() { printf -- '---\nformat 1\nname news\nabout Tries things\n%s\n---\n%s\n' "$1" "$2" > news/agent.md; git add . && git commit -q -m x; git rev-parse HEAD; }
    [ "$(write $'run sh\nrun python3' 'You are the first.')" = ${one} ]
    [ "$(write $'run sh\nrun python3' 'You are the second.')" = ${two} ]
  '';
  one = "1d9a454f4eb7369c395f7b7f6c60672e63b29c37";
  two = "cdc5adef14dee8ccec18ab0304d06b74236d76a9";
  # Whatever stands behind `do:` is what it does, and then it says what came of it.
  model = pkgs.writeText "model.py" ''
    import http.server, json
    text = lambda m: m["content"] if isinstance(m["content"], str) else "".join(p.get("text", "") for p in m["content"] or [])
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            b = json.loads(self.rfile.read(int(self.headers["content-length"]))); last = text(b["messages"][-1])
            with open("/run/model/asked", "a") as f: f.write(json.dumps([self.headers.get("authorization"), self.path, b]) + "\n")
            m = {"role": "assistant", "content": "It said: " + last}
            if b["messages"][-1]["role"] == "user" and "do: " in last: m = {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "run", "arguments": json.dumps({"program": "sh", "args": ["-c", last.split("do: ", 1)[1].split("\n")[0]]})}}]}
            raw = json.dumps({"id": "x", "object": "chat.completion", "choices": [{"index": 0, "message": m, "finish_reason": "stop"}], "usage": {"prompt_tokens": 9, "completion_tokens": 2}}).encode()
            self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
    http.server.ThreadingHTTPServer(("127.0.0.1", 8123), Handler).serve_forever()
  '';
  # The same programs in another place, as after an update.
  newer = pkgs.symlinkJoin { name = "harness-newer"; paths = [ package ]; };
in pkgs.testers.runNixOSTest {
  name = "harness";
  globalTimeout = 7200;
  nodes.machine = { lib, ... }: {
    imports = [ module ];
    virtualisation.memorySize = 2048;
    systemd.services.model = { wantedBy = [ "multi-user.target" ]; before = [ "harness-main.service" ]; serviceConfig = { ExecStart = "${pkgs.python3}/bin/python3 ${model}"; RuntimeDirectory = "model"; }; };
    # Made when the machine starts, as a program for secrets would do it.
    system.activationScripts.key = "mkdir -p /run/secrets; test -e /run/secrets/model || (umask 077; head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \\n' > /run/secrets/model)";
    services.harness = {
      enable = true; inherit package;
      homes.main = {
        settings = ''
          model main
            format openai
            path /main/chat/completions
            id pretend
            input 1
            output 1
        '';
        routes.main = { upstream = "http://127.0.0.1:8123"; key = "/run/secrets/model"; };
        agents.news = { source = "file://${repo}//news"; revision = lib.mkDefault one; give = lib.mkDefault [ "run sh" "run python3" ]; };
        backup.keep = 1;
      };
      # One that its owner sets up by hand.
      homes.other.channels = [ "webhook" ];
    };
    specialisation.newer.configuration.services.harness = { package = lib.mkForce newer; homes.main.agents.news = { revision = two; give = [ "run sh" ]; }; };
    # Back to the programs from before, with one agent more whose source isn't there.
    specialisation.lost.configuration.services.harness.homes.main.agents = { a-gone = { source = "file:///nowhere//x"; revision = one; }; news = { revision = two; give = [ "run sh" ]; }; };
    specialisation.off.configuration.services.harness.enable = lib.mkForce false;
  };
  testScript = ''
    home = "/var/lib/harness/main/home"
    def ask(words):
        said = machine.succeed(f"harness-main ask news '{words}'"); machine.log(f"news: {said}"); return said
    def switch(to): return machine.succeed(f"/run/booted-system/specialisation/{to}/bin/switch-to-configuration test 2>&1")
    # A repository in the store belongs to somebody else, and Git asks whether that is all right.
    machine.wait_for_unit("harness-main.service")
    machine.wait_for_unit("harness-main-agents.service")

    with subtest("it answers, with a key that only the broker has"):
        key = machine.succeed("cat /run/secrets/model").strip()
        assert "It said: " in ask("hello")
        assert f"Bearer {key}" in machine.succeed("cat /run/model/asked")
        machine.fail(f"grep -rqF {key} /var/lib/harness")
        machine.fail(f"grep -qF {key} /nix/store/*settings* /etc/systemd/system/harness-*.service")
        assert f"Bearer {key}" not in ask("do: cat /run/credentials/harness-main.service/main /run/secrets/model; env; echo over") and "over" in ask("do: echo over")
        assert key not in ask("do: cat /run/credentials/harness-main.service/main; ls /run")

    with subtest("its programs run, each in a sandbox, within the walls of the unit"):
        assert "1764" in ask("do: python3 -c \"print(42 * 42)\"")
        assert "no way out" in ask("do: python3 -c \"import socket; socket.create_connection((chr(49)+chr(50)+chr(55)+chr(46)+chr(48)+chr(46)+chr(48)+chr(46)+chr(49), 8123), 2)\" || echo no way out")
        machine.log(machine.succeed("systemd-analyze security harness-main.service --no-pager"))

    with subtest("the agent is what its commit says"):
        assert "came commit ${one}" in machine.succeed(f"cat {home}/agents/news/from")
        assert "You are the first." in machine.succeed("tail -n1 /run/model/asked")

    with subtest("one that isn't set up doesn't start, and isn't a failure"):
        machine.fail("systemctl is-active harness-other.service"); machine.fail("systemctl is-failed harness-other.service harness-other-webhook.service")
        machine.succeed("printf key | harness-other init http://127.0.0.1:8123 pretend")
        assert "isn't running" in machine.fail("harness-other ask ada hi 2>&1"); machine.succeed("systemctl start harness-other.service"); assert "> hi" in machine.succeed("harness-other ask ada hi"); machine.succeed("systemctl is-active harness-other.service")
        # One that was started by hand makes room.
        machine.succeed("systemctl stop harness-other.service; runuser -u harness -- env HARNESS_HOME=/var/lib/harness/other/home HOME=/var/lib/harness/other ${package}/bin/harness up; systemctl start harness-other.service; sleep 3; systemctl is-active harness-other.service")

    with subtest("it comes back by itself"):
        machine.succeed("systemctl kill -s KILL --kill-whom=main harness-main.service"); machine.wait_until_succeeds("test \"$(systemctl show -P NRestarts harness-main.service)\" = 1 && systemctl is-active harness-main.service", 120); assert "> again" in ask("again")

    with subtest("what was changed by hand is kept"):
        machine.succeed(f"echo '# mine' >> {home}/settings")

    with subtest("an upgrade makes a backup first, and takes away what isn't given any more"):
        machine.succeed("touch -d 2020-01-01 /var/lib/harness/main/backups/before-20200101-000000-x.tar")
        print(switch("newer")); machine.wait_for_unit("harness-main-agents.service")
        assert "# mine" in machine.succeed(f"cat {home}/settings.yours") and "# mine" not in machine.succeed(f"cat {home}/settings")
        backups = machine.succeed("ls /var/lib/harness/main/backups").split(); assert len(backups) == 1 and "20200101" not in backups[0], backups
        assert "agents/news" in machine.succeed(f"tar tf /var/lib/harness/main/backups/{backups[0]}")
        came = machine.succeed(f"cat {home}/agents/news/from"); assert "came commit ${two}" in came and "\nrun sh" in came and "\nrun python3" not in came, came
        assert "> hello" in ask("hello"); last = machine.succeed("tail -n1 /run/model/asked"); assert "You are the second." in last and "again" in last

    with subtest("without a backup nothing starts, and an agent whose source is gone keeps nobody else from anything"):
        machine.succeed("mv /var/lib/harness/main/backups /var/lib/harness/main/b && touch /var/lib/harness/main/backups")
        print(machine.execute("/run/booted-system/specialisation/lost/bin/switch-to-configuration test 2>&1")[1])
        machine.fail("systemctl is-active harness-main.service"); assert "${newer}" in machine.succeed("cat /var/lib/harness/main/programs")
        machine.succeed("rm /var/lib/harness/main/backups && mv /var/lib/harness/main/b /var/lib/harness/main/backups; systemctl reset-failed; systemctl start harness-main.service"); machine.execute("systemctl start harness-main-agents.service")
        machine.succeed("systemctl is-failed harness-main-agents.service"); assert "a-gone stays as it was" in machine.succeed("journalctl -u harness-main-agents.service --no-pager"); assert "> still here" in ask("still here")
        now = machine.succeed("ls /var/lib/harness/main/backups").split(); assert len(now) == 1 and now != backups, now

    with subtest("taken out, it is gone and everything it knew is there"):
        print(switch("off")); machine.fail("systemctl is-active harness-main.service"); machine.succeed(f"test -d {home}/store && test -s {home}/agents/news/from"); machine.fail("which harness-main")
  '';
}
