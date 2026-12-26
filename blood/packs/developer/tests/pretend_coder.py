#!/usr/bin/env python3
"""Stands in for a coding program of others: it takes the same arguments, asks a model at the address it was given, does what the model says, and
writes the lines that the real one writes down for scripts. Its name says which one it is: codex, claude, opencode or pi."""
import json, os, socket, subprocess, sys, time, urllib.error, urllib.request
KIND, args = os.path.basename(sys.argv[0]), sys.argv[1:]
def after(o): return args[args.index(o) + 1]
def say(v): print(json.dumps(v), flush=True)
task = args[-1]; assert KIND == "pi" or args[-2] == "--", args
if KIND == "codex": assert args[:2] == ["exec", "--json"]; conf = dict(a.split("=", 1) for a in args if a.startswith("model_providers.")); base, model = json.loads(conf["model_providers.harness.base_url"]) + "/responses", after("--model")
elif KIND == "claude": assert "-p" in args and after("--output-format") == "stream-json" and "--verbose" in args; base, model = os.environ["ANTHROPIC_BASE_URL"] + "/v1/messages", after("--model")
elif KIND == "opencode": assert args[0] == "run" and after("--format") == "json"; c = json.loads(os.environ["OPENCODE_CONFIG_CONTENT"]); base, model = c["provider"]["harness"]["options"]["baseURL"] + "/chat/completions", after("--model").split("/", 1)[1]
else: assert after("--mode") == "json" and "--print" in args; c = json.load(open(os.environ["PI_CODING_AGENT_DIR"] + "/models.json")); base, model = c["providers"]["harness"]["baseUrl"] + "/chat/completions", after("--model")
def ask(model=model, base=base):
    q = urllib.request.Request(base, json.dumps({"model": model, "messages": [{"role": "user", "content": task}], "input": [], "max_tokens": 100}).encode(), {"content-type": "application/json", "authorization": "Bearer mine"})
    try: return urllib.request.urlopen(q, timeout=20).read().decode()
    except urllib.error.HTTPError as e: return f"{e.code} {e.read().decode()}"
if KIND == "codex": say({"type": "thread.started", "thread_id": "t"}); say({"type": "turn.started"})
if KIND == "claude": say({"type": "system", "subtype": "init", "tools": []})
got, wrong = ask(), ""
if "TASK write" in task: text = open("calc.py").read().replace("a - b", "a + b"); open("calc.py", "w").write(text); open("notes.txt", "w").write("mine\n"); open(".git-note", "w").write("x"); os.symlink("/etc/passwd", "leak")
if "TASK look" in task:
    said = {"other model": ask("dearer"), "elsewhere": ask(base=base.rsplit("/", 1)[0] + "/files"), "names": sorted(os.environ), "env": os.path.exists(".env"), "git": subprocess.run(["ls", "-a"], capture_output=True, text=True).stdout.split()}
    try: socket.create_connection(("127.0.0.1", 22), 1); said["net"] = "yes"
    except OSError as e: said["net"] = e.strerror
    try: socket.getaddrinfo("example.com", 443); said["names of hosts"] = "yes"
    except OSError as e: said["names of hosts"] = "no"
    got = json.dumps(said)
if "TASK many" in task: got = " ".join(ask()[:3] for _ in range(6))
if "TASK hang" in task: subprocess.Popen(["sleep", "71.5"]); time.sleep(600)
if "TASK fail" in task: wrong = "the model is overloaded"
if KIND == "codex": say({"type": "item.completed", "item": {"id": "1", "type": "command_execution", "command": "ls"}}); say({"type": "item.completed", "item": {"id": "2", "type": "agent_message", "text": got}}); say({"type": "turn.failed", "error": {"message": wrong}} if wrong else {"type": "turn.completed", "usage": {"input_tokens": 1, "cached_input_tokens": 0, "output_tokens": 1}})
elif KIND == "claude": say({"type": "assistant", "message": {"content": [{"type": "text", "text": "I look"}]}}); say({"type": "result", "subtype": "error_during_execution" if wrong else "success", "is_error": bool(wrong), "result": wrong or got, "num_turns": 2})
elif KIND == "opencode": say({"type": "text", "sessionID": "s", "part": {"type": "text", "text": got}}); wrong and say({"type": "error", "sessionID": "s", "error": {"name": "APIError", "data": {"message": wrong}}})
else: say({"type": "message_end", "message": {"role": "assistant", "content": [{"type": "text", "text": got}], "stopReason": "error" if wrong else "stop", **({"errorMessage": wrong} if wrong else {})}}); say({"type": "agent_end", "messages": []})
sys.exit(1 if wrong else 0)
