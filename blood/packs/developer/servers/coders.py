"""Coding programs of others as workers: Codex, Claude Code, OpenCode and Pi, each in the way its makers wrote down for scripts. One works in a
box on a copy of the work area. It has no network but for one model of the harness's broker, and so no key either."""
import difflib, json, os, re, tarfile
from safe import Area, No, parts_of, shown
import bundle, jobs

PORT = 8319
AT = f"http://127.0.0.1:{PORT}"


def codex(c, task):
    p = "model_providers.harness."
    return ([c["program"], "exec", "--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "--model", c["model"], *[x for k, v in {"model_provider": '"harness"', p + "name": '"harness"', p + "base_url": f'"{AT}/v1"', p + "wire_api": '"responses"', "analytics.enabled": "false", "check_for_update_on_startup": "false"}.items() for x in ("-c", f"{k}={v}")], "--", task],
            {"CODEX_HOME": "/tmp"}, {}, {"/v1/responses": "/responses"})
def claude(c, task):
    return ([c["program"], "-p", "--output-format", "stream-json", "--verbose", "--dangerously-skip-permissions", "--strict-mcp-config", "--model", c["model"], "--", task],
            {"ANTHROPIC_BASE_URL": AT, "ANTHROPIC_API_KEY": "none", "ANTHROPIC_SMALL_FAST_MODEL": c["model"], "ANTHROPIC_DEFAULT_HAIKU_MODEL": c["model"], "CLAUDE_CONFIG_DIR": "/tmp/claude", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "DISABLE_AUTOUPDATER": "1", "IS_SANDBOX": "1"}, {}, {"/v1/messages": "/messages", "/v1/messages/count_tokens": "/messages/count_tokens"})
def opencode(c, task):
    conf = {"provider": {"harness": {"npm": "@ai-sdk/openai-compatible", "name": "harness", "options": {"baseURL": f"{AT}/v1", "apiKey": "none"}, "models": {c["model"]: {"name": c["model"]}}}}, "small_model": f"harness/{c['model']}", "autoupdate": False, "share": "disabled"}
    return [c["program"], "run", "--format", "json", "--model", f"harness/{c['model']}", "--", task], {"OPENCODE_CONFIG_CONTENT": json.dumps(conf), "OPENCODE_PERMISSION": '"allow"', "OPENCODE_DISABLE_AUTOUPDATE": "1", "OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_DISABLE_LSP_DOWNLOAD": "1"}, {}, {"/v1/chat/completions": "/chat/completions"}
def pi(c, task):
    conf = {"providers": {"harness": {"baseUrl": f"{AT}/v1", "api": "openai-completions", "apiKey": "none", "models": [{"id": c["model"]}]}}}
    return ["sh", "-c", 'mkdir -p /tmp/pi && cp /given/models.json /tmp/pi/ && exec "$@"', "sh", c["program"], "--mode", "json", "--print", "--no-session", "--offline", "--provider", "harness", "--model", c["model"], task], {"PI_CODING_AGENT_DIR": "/tmp/pi"}, {"models.json": json.dumps(conf)}, {"/v1/chat/completions": "/chat/completions"}
KINDS = {"codex": codex, "claude": claude, "opencode": opencode, "pi": pi}


def heard(kind, raw):
    """What it said last, and whether it says that it failed, from the lines that each of them writes."""
    text, wrong, own = "", "", {}
    for l in raw.splitlines():
        try: v = json.loads(l)
        except ValueError: continue
        if not isinstance(v, dict): continue
        t = v.get("type"); some = lambda x: x if isinstance(x, dict) else {}
        try:
            if kind == "codex":
                if t == "item.completed" and some(v.get("item")).get("type") == "agent_message": text = str(v["item"].get("text", ""))
                elif t == "turn.failed": wrong = str(some(v.get("error")).get("message", "it failed"))
                elif t == "error": wrong = str(v.get("message", "it failed"))
                elif t == "turn.completed": wrong = ""
            elif kind == "claude" and t == "result":
                text = str(v.get("result") or ""); own = {"turns": v.get("num_turns")}
                if v.get("is_error") or v.get("subtype") != "success": wrong = str(v.get("subtype") if v.get("subtype") != "success" else text or "it failed")
            elif kind == "opencode":
                if t == "text": text = str(some(v.get("part")).get("text", ""))
                elif t == "error": wrong = str(some(some(v.get("error")).get("data")).get("message") or some(v.get("error")).get("name") or "it failed")
            elif kind == "pi" and t == "message_end" and some(v.get("message")).get("role") == "assistant":
                m = v["message"]; said = "".join(p.get("text", "") for p in m.get("content") or [] if some(p).get("type") == "text"); text = said or text; wrong = str(m.get("errorMessage") or "it failed") if m.get("stopReason") == "error" else ""
        except (TypeError, AttributeError): continue
    return text, wrong, own


class Coders:
    def __init__(self, folder, area, coders, more): self.area, self.coders, self.more = area, coders, more; self.jobs = jobs.Jobs(folder, more); self.jobs.mend()
    def start(self, name, task, wait):
        c = self.coders.get(name)
        if not c: raise No(f"there is no `{shown(str(name))}`. There are {', '.join(self.coders)}")
        if not str(task or "").strip() or "\0" in task or len(task) > 100_000: raise No("say in `task` what is to be done")
        # It begins with words of ours, so it is never taken for an option.
        command, env, files, asks = KINDS[c["kind"]](c, "This is your task:\n\n" + task + "\n\nWork only in the current folder. There is no network. At the end say in a few sentences what you changed, how you know that it works, and what is left.")
        place = {"name": name, "kind": "box", "run": [], "env": {**env, **c["env"]}, "see": c["see"], "aside": bundle.ASIDE, "network": "none", "outlives": False, **{k: c[k] for k in ("seconds", "memory", "output", "at_once")}, "processes": 1024, "cpus": 0}
        door = {"port": PORT, "broker": c["broker"], "to": f"/{c['route']}{c['path']}", "asks": asks, "models": [c["model"]], "most": c["requests"]}
        return self.told(self.jobs.wait(self.jobs.start(place, command, self.area, files=files, door=door, keep_in=True, coder=c["kind"]), wait))
    def told(self, job):
        out = [jobs.summary(job)]
        if job.over():
            open(job.path("heard"), "w").close(); text, wrong, own = heard(job.spec["coder"], job.tail(job.spec["conf"]["output"] << 20)); n = job.spec.get("asked_models") or {}; c = job.spec.get("change")
            if n: out.append(f"It asked its model {n['asked']} times, with {n['in']} tokens in and {n['out']} out by the provider's count" + (f", and {n['refused']} questions were refused" if n["refused"] else "") + ". That isn't in your own limits.")
            if wrong: out.append(f"IT SAYS THAT IT FAILED: {shown(wrong, 500)}")
            if text: out.append("It says, and nobody has checked it:\n" + text[-6000:])
            elif job.spec["state"] == "ended" and not wrong: out.append("It said nothing at its end." + (f" The end of its output:\n{job.tail(1500)}" if job.said() else ""))
            out.append("What it changed. Look at the `diff` before you `bring` it:\n" + bundle.told(c) if c else "It changed no files.")
        return "\n\n".join(out)
    def diff(self, job, paths=()):
        if not job.over(): raise No("it isn't over yet")
        c = job.spec.get("change") or {}; want = [parts_of(p) for p in paths]; names = [p for p in sorted(c) if not want or any(parts_of(p)[:len(w)] == w for w in want)]; back = Area(job.path("back")); was = {}
        with tarfile.open(job.path("in.tar")) as t:
            for m in t:
                if m.name in names and m.isreg(): was[m.name] = t.extractfile(m).read()
        return differences([(p, was.get(p), (back.is_now(p) or ("",))[1:2]) for p in names]) or "Nothing is different."


def differences(files, most=60_000):
    out = []
    for path, a, b in files:
        b = b[0] if b else None
        if isinstance(b, str): out.append(f"{shown(path)} is a link to {shown(b)} now\n"); continue
        try: x, y = [(d or b"").decode("utf-8") for d in (a, b)]
        except UnicodeDecodeError: out.append(f"{shown(path)} isn't text\n"); continue
        if "\0" in x + y or len(x) + len(y) > 2_000_000: out.append(f"{shown(path)} isn't text, or is too large to show\n"); continue
        out += [l if l.endswith("\n") else l + "\n\\ No newline at end of file\n" for l in difflib.unified_diff(x.splitlines(True), y.splitlines(True), "/dev/null" if a is None else "a/" + shown(path), "/dev/null" if b is None else "b/" + shown(path))]
    text = "".join(out); return text if len(text) <= most else text[:most] + "\n[more was left out. Name `paths`]"
