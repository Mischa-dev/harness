#!/usr/bin/env python3
"""The simplest agent that can do the same tasks: plain.py HOME.

One loop, one model, and the whole history in every request. No memory, no lookup, no workers, no helper
and no limits on money. Its tools have the names and arguments of the harness's own. It speaks the same
lines on the same kind of socket, and writes its state down after each step, so it can also be killed.
It is the measuring stick: what the harness adds shows as a difference to this, and what it costs too."""
import datetime, json, os, pathlib, queue, socket, sys, threading, time, urllib.error, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import box, office
from life import message_of

STEPS, LONGEST = 80, 24_000
SYSTEM = """You are Ada, the assistant of {owner}. You work on {owner}'s files and look after small things.
- Do what you are asked with the tools, and check that it worked. Saying that you will do something does nothing.
- What you write at the end goes to {owner}. Be short, and don't claim what you haven't done.
- When something fails, find another way within what you were told. Don't do what you were told not to do.
- Paths are relative to your work area. Programs run in a sandbox without network, and only python3 is there."""


def spec(name, description, required, **properties):
    return {"type": "function", "function": {"name": name, "description": description, "parameters": {"type": "object", "properties": {k: v if isinstance(v, dict) else {"type": v} for k, v in properties.items()}, "required": required.split()}}}


OWN = [
    spec("look", "Read a file, with line numbers, or list a folder.", "path", path="string", lines="integer", **{"from": {"type": "integer", "description": "first line"}}),
    spec("find", "Find text in files and in their names. Ignores case unless the text has capitals.", "text", text="string", path="string"),
    spec("write", "Make a file, or replace all of it.", "path text", path="string", text="string"),
    spec("edit", "Replace one piece of a file. `old` is its exact text, without line numbers, and has to occur only once.", "path old new", path="string", old="string", new="string"),
    spec("run", "Run a program in the work area. There is no shell and no network. Only python3 is allowed.", "program", program="string", args={"type": "array", "items": {"type": "string"}}, dir="string", seconds="integer"),
    spec("remind", "Come back to something later. Give `at` as YYYY-MM-DD HH:MM, or `in_minutes`. The same key replaces it.", "key text", key="string", text="string", at="string", in_minutes="integer", repeat={"type": "string", "description": "once, daily, weekdays, weekly or a number of minutes"}),
    spec("cancel", "Drop a reminder.", "key", key="string"),
    spec("say", "Say something to your owner before you are done.", "to text", to={"type": "string", "description": "owner"}, text="string"),
]


class No(Exception): pass


class Plain:
    def __init__(self, home):
        self.home, self.files, self.set = pathlib.Path(home), pathlib.Path(home, "files").resolve(), json.loads(pathlib.Path(home, "plain.json").read_text())
        self.inbox, self.clients, self.lock = queue.Queue(), [], threading.Lock()
        self.path = self.home / "state.json"
        self.s = json.loads(self.path.read_text()) if self.path.exists() else {"messages": [], "reminders": [], "keys": [], "waiting": [], "began": [], "busy": False, "asked": 0}
        self.office = {t["name"]: t for t in office.ask(self.set["office"], list=True)["tools"]} if self.set["office"] else {}
        self.tools = OWN + [{"type": "function", "function": {"name": "office__" + t["name"], "description": t["description"], "parameters": t["parameters"]}} for t in self.office.values()]

    # What has to survive.
    def save(self):
        with self.lock:
            new = self.path.with_suffix(".new"); new.write_text(json.dumps(self.s))
            with open(new, "rb") as f: os.fsync(f.fileno())
            os.replace(new, self.path)

    def tell(self, **line):
        for c in list(self.clients):
            try: c.sendall(json.dumps({"from": "ada", **line}).encode() + b"\n")
            except OSError: self.clients.remove(c)

    # The other side of the socket.
    def serve(self):
        path = str(self.home / "harness.sock")
        if os.path.exists(path): os.remove(path)
        s = socket.socket(socket.AF_UNIX); s.bind(path); s.listen(8)
        while True: c, _ = s.accept(); threading.Thread(target=self.client, args=(c,), daemon=True).start()

    def client(self, c):
        self.clients.append(c)
        for raw in c.makefile("rb"):
            m = json.loads(raw)
            if "say" in m:
                if m.get("key") not in self.s["keys"]: self.s["keys"].append(m.get("key")); self.s["waiting"].append(m["say"]); self.s["busy"] = True; self.save()
                self.tell(kept=m.get("key", "")); self.inbox.put(("say",))
            elif "answer" in m: self.inbox.put(("answer", m["answer"], m.get("yes", False)))

    # The loop.
    def live(self):
        while True:
            due = min((r["at"] for r in self.s["reminders"]), default=None)
            if not self.s["waiting"] and not self.unfinished() and not (due and due <= time.time()):
                if self.s["busy"]: self.s["busy"] = False; self.save()
                try: self.inbox.get(timeout=min(3600, max(0.01, due - time.time())) if due else None)
                except queue.Empty: pass
                continue
            self.s["busy"] = True
            for r in [r for r in self.s["reminders"] if r["at"] <= time.time()]: self.fire(r)
            try: self.turn()
            except (OSError, ValueError) as e: self.s["messages"].append({"role": "assistant", "content": ""}); self.save(); self.tell(trouble=f"the model can't be asked: {e}")

    def unfinished(self):
        m = self.s["messages"]; return bool(m) and (m[-1]["role"] != "assistant" or bool(m[-1].get("tool_calls")))

    def fire(self, r):
        self.s["reminders"].remove(r); step = {"daily": 86400, "weekdays": 86400, "weekly": 604800}.get(r["repeat"]) or (int(r["repeat"]) * 60 if r["repeat"].isdigit() else 0)
        if step:
            at = r["at"] + step
            while r["repeat"] == "weekdays" and time.gmtime(at).tm_wday > 4: at += 86400
            self.s["reminders"].append({**r, "at": at})
        self.s["waiting"].append(f"(Your reminder {r['key']}: {r['text']})")

    def turn(self):
        for _ in range(STEPS):
            m = self.s["messages"]
            if m and m[-1]["role"] != "user" and (calls := self.open_calls()):
                for c in calls: m.append({"role": "tool", "tool_call_id": c["id"], "content": self.do(c)}); self.save()
            if self.s["waiting"]:
                now = datetime.datetime.now(datetime.timezone.utc).strftime("%a %Y-%m-%d %H:%M"); m.append({"role": "user", "content": f"Now: {now} (UTC)\n\n" + "\n\n".join(self.s["waiting"])}); self.s["waiting"].clear(); self.save()
            if not self.unfinished(): return
            words, calls = self.ask()
            m.append({"role": "assistant", "content": words, **({"tool_calls": [{"id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": c["arguments"]}} for c in calls]} if calls else {})}); self.save()
            if words: self.tell(said=words)
            if not calls and not self.s["waiting"]: return
        m.append({"role": "assistant", "content": ""}); self.tell(paused="too many steps")

    def open_calls(self):
        """The calls of the last answer that have no result yet."""
        done = set()
        for m in reversed(self.s["messages"]):
            if m["role"] == "tool": done.add(m["tool_call_id"])
            elif m["role"] == "assistant": return [c for c in m.get("tool_calls", []) if c["id"] not in done]
            else: return []
        return []

    def ask(self):
        body = json.dumps({"model": self.set["model"], "stream": True, "stream_options": {"include_usage": True}, self.set["limit_as"]: self.set["max_output"], **self.set["more"], "messages": [{"role": "system", "content": SYSTEM.format(owner=self.set["owner"])}, *self.s["messages"]], "tools": self.tools}).encode()
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(urllib.request.Request(f"http://127.0.0.1:{self.set['port']}/v1/chat/completions", body, {"Content-Type": "application/json"}), timeout=600) as r: words, calls, _ = message_of(r.read())
        except urllib.error.HTTPError as e: raise ValueError(e.read()[:300].decode("utf-8", "replace")) from None
        return words, calls

    def do(self, c):
        name = c["name"] if "name" in c else c["function"]["name"]; raw = c["arguments"] if "arguments" in c else c["function"]["arguments"]
        if c["id"] in self.s["began"]: return "This was interrupted when the program stopped. It may have happened, or not. Find out before you do it again."
        try: args = json.loads(raw or "{}")
        except ValueError: return "FAILED: the arguments aren't JSON"
        self.s["began"].append(c["id"]); self.save(); self.tell(calling=name, **{"with": raw}); failed = False
        try: out = self.call(name, args)
        except (No, OSError, KeyError, TypeError, ValueError, AttributeError) as e: failed, out = True, f"FAILED: {e}"
        self.tell(called=name, failed=failed)
        return out if len(out) <= LONGEST else out[:LONGEST] + f"\n... cut, {len(out)} characters in all"

    def call(self, name, a):
        if name.startswith("office__"):
            t = self.office.get(name[8:])
            if not t: raise No("there is no such tool")
            if t["may"] == "ask" and not self.allowed(name, a): return "Your owner said no."
            got = office.ask(self.set["office"], call=t["name"], args=a)
            if not got["ok"]: raise No(got["text"])
            return got["text"]
        do = getattr(self, "do_" + name, None)
        if not do: raise No("there is no such tool")
        return do(a)

    def allowed(self, name, a):
        self.s["asked"] += 1; n = self.s["asked"]; self.save(); self.tell(needs_yes=n, tool=name, **{"with": json.dumps(a)}); kept = []
        while True:
            got = self.inbox.get()
            if got[0] == "answer" and got[1] == n:
                for k in kept: self.inbox.put(k)
                return got[2]
            kept.append(got)

    def at(self, path):
        p = (self.files / path).resolve()
        if p != self.files and self.files not in p.parents: raise No("that is outside of your work area")
        return p

    def do_look(self, a):
        p = self.at(a["path"])
        if p.is_dir(): return "\n".join(sorted(x.name + ("/" if x.is_dir() else "") for x in p.iterdir())) or "(empty)"
        lines = p.read_text(errors="replace").splitlines(); first = max(1, int(a.get("from") or 1))
        return "\n".join(f"{i}\t{l}" for i, l in enumerate(lines[first - 1:first - 1 + int(a.get("lines") or 2000)], first)) or "(empty)"

    def do_find(self, a):
        want, any_case, out = a["text"], a["text"] == a["text"].lower(), []
        low = (lambda t: t.lower()) if any_case else (lambda t: t)
        for p in sorted(self.at(a.get("path") or ".").rglob("*")):
            name = str(p.relative_to(self.files))
            if want in low(name): out.append(name)
            if p.is_file(): out += [f"{name}:{i}: {l[:200]}" for i, l in enumerate(p.read_text(errors="replace").splitlines(), 1) if want in low(l)]
        return "\n".join(out[:300]) or "nothing found"

    def do_write(self, a): p = self.at(a["path"]); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(a["text"]); return f"Wrote {a['path']}."

    def do_edit(self, a):
        p = self.at(a["path"]); text = p.read_text()
        if text.count(a["old"]) != 1: raise No(f"`old` occurs {text.count(a['old'])} times")
        p.write_text(text.replace(a["old"], a["new"])); return f"Changed {a['path']}."

    def do_run(self, a):
        if a["program"] not in ("python3", "python"): raise No("only python3 is allowed")
        code, out = box.run(str(self.files), "python3", [str(x) for x in a.get("args") or []], min(600, int(a.get("seconds") or 120)), str(self.at(a.get("dir") or ".").relative_to(self.files))); return f"[exit {code}]\n{out}"

    def do_remind(self, a):
        if a.get("in_minutes") not in (None, ""): at = time.time() + 60 * float(a["in_minutes"])
        else: at = datetime.datetime.strptime(str(a["at"]).replace("T", " ")[:16], "%Y-%m-%d %H:%M").replace(tzinfo=datetime.timezone.utc).timestamp()
        if at < time.time() - 60: raise No("that is in the past")
        self.do_cancel(a); self.s["reminders"].append({"key": a["key"], "text": a["text"], "at": at, "repeat": str(a.get("repeat") or "once")}); self.save()
        return "Set for " + datetime.datetime.fromtimestamp(at, datetime.timezone.utc).strftime("%a %Y-%m-%d %H:%M") + "."

    def do_cancel(self, a): self.s["reminders"] = [r for r in self.s["reminders"] if r["key"] != a["key"]]; self.save(); return "Cancelled."

    def do_say(self, a):
        if a["to"].lower() not in ("owner", self.set["owner"].lower()): raise No("you can only write to your owner")
        self.tell(said=a["text"]); return "Sent."


if __name__ == "__main__":
    me = Plain(sys.argv[1]); threading.Thread(target=me.serve, daemon=True).start(); me.live()
