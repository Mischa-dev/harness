"""Signal, through https://github.com/AsamK/signal-cli, which has a number of its own and runs beside this. Never tried with the
real one: it is built from man/signal-cli.1.adoc and man/signal-cli-jsonrpc.5.adoc at eeb81bf8b1244a8e567c69c7548690090a636ccd, read
on 2026-12-26, and tested with `pretend_signal.py`.

    signal-cli -a +15550100 daemon --http 127.0.0.1:8080

There is no key here: signal-cli keeps its own, and whoever can reach that port on this machine can write as the bot.
An account is `signal:` and somebody's id at Signal, and a group `signal:g.` and its id, with `-` and `_` for `+` and `/`.
"""
import base64, http.client, json, re, urllib.parse
from gateway import Declined, Gateway, Later, ask, put_file


class Signal(Gateway):
    name, title, longest, size, types = "signal", "Signal", 1900, staticmethod(lambda text: len(text.encode("utf-8", "replace"))), 12.0

    def line(self, seconds):
        u = urllib.parse.urlsplit(self.here.setting("service", "http://127.0.0.1:8080")); return http.client.HTTPConnection(u.hostname, u.port, timeout=seconds)

    def rpc(self, method, **given):
        self.pace.wait(""); l = self.line(120)
        try:
            l.request("POST", "/api/v1/rpc", json.dumps({"jsonrpc": "2.0", "id": "1", "method": method, "params": given}), {"Content-Type": "application/json"})
            r = l.getresponse(); got = json.loads(r.read())
        except (OSError, ValueError, http.client.HTTPException) as e: raise Later(f"signal-cli can't be reached: {type(e).__name__}") from None
        finally: l.close()
        if "error" not in got: return got.get("result")
        code, words = got["error"].get("code"), got["error"].get("message", "")
        # signal-cli.1.adoc, "Exit codes". That these are the codes here too, only negative, is a guess.
        if code == -5: self.pace.slow("", 60); raise Later("Signal says to slow down", 60)
        if code in (-2, -3): raise Later(f"signal-cli: {words}"[:200])
        raise Declined(200, code, words)

    def check(self):
        me = self.rpc("getUserStatus", recipient=[self.here.setting("number")])[0]       # what it answers with is a guess
        self.notes["me"] = me["uuid"]; self.notes.save(); return f"signed in as {me['number']}"

    def ask_more(self, given):
        if not self.here.setting("number"):
            number = ask("The bot's number, such as +15550100:", False)
            with open(self.folder + "/settings", "a") as f: f.write(f"to {self.here.agent()}\nnumber {number}\n")

    def listen(self):
        l = self.line(None)
        try:
            l.request("GET", "/api/v1/events", headers={"Accept": "text/event-stream", **({"Last-Event-ID": self.notes["event"]} if self.notes.get("event") else {})})
            r = l.getresponse(); id, data = "", []
            if r.status != 200: raise Later(f"signal-cli answered {r.status}")
            for raw in r:
                field, _, value = raw.decode().rstrip("\r\n").partition(":"); value = value.removeprefix(" ")
                if field == "id": id = value
                elif field == "data": data.append(value)
                elif not raw.strip() and data: self.later(self.take, id, json.loads("\n".join(data))); data = []
        finally: l.close()
        raise Later("signal-cli hung up")

    def take(self, id, got):
        e = got.get("envelope") or {}; m = e.get("dataMessage"); who = e.get("sourceUuid")
        if m and who and who != self.notes.get("me") and (m.get("message") or m.get("attachments")): self.message(who, e, m)
        self.notes["event"] = id; self.notes.save()

    def message(self, who, e, m):
        me, group, text, said = self.notes.get("me"), (m.get("groupInfo") or {}).get("groupId", ""), m.get("message") or "", m.get("mentions") or []
        meant = not group or any(x.get("uuid") == me for x in said) or (m.get("quote") or {}).get("authorUuid") == me
        for x in sorted(said, key=lambda x: x.get("start", 0)): text = text.replace("\ufffc", "" if x.get("uuid") == me else self.called(x.get("uuid") or "somebody", x.get("name")), 1)
        files = [(a.get("filename") or a["id"], a.get("size") or 0, lambda path, a=a: put_file(path, base64.b64decode(self.rpc("getAttachment", id=a["id"], **({"groupId": group} if group else {"recipient": who}))["data"]))) for a in m.get("attachments") or []]
        self.heard(who, str(e["timestamp"]), text, name=e.get("sourceName") or "", at="g." + group.rstrip("=").replace("+", "-").replace("/", "_") if group else "",
                   title=(m.get("groupInfo") or {}).get("groupName") or ("a group" if group else ""), private=not group, meant=meant, files=files)

    def where(self, to):
        if not to.startswith("g."): return {"recipient": [to]}
        g = to[2:].replace("-", "+").replace("_", "/"); return {"groupId": g + "=" * (-len(g) % 4)}

    # A message is known by who sent it and when. Sent once more with the same moment, it is the same message, which phones show once.
    def post(self, to, text, id, again, since, code=None): return str(self.rpc("send", message=text, timestamp=round(since * 1000), **self.where(to))["timestamp"])
    def upload(self, to, file, id, again, since):
        name = re.sub(r"[;,\s]", "_", file["name"])
        with open(file["path"], "rb") as f: self.rpc("send", message="", timestamp=round(since * 1000), attachments=[f"data:{file['type']};filename={name};base64,{base64.b64encode(f.read()).decode()}"], **self.where(to))
    def typing(self, to): self.rpc("sendTyping", **self.where(to))


if __name__ == "__main__": Signal.main()
