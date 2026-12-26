"""What a service gets, and what it may do. To add one of your own, put a file beside services/openai.py with a function for each
thing it can do, and name it in services.json as `kind`:

    def hear(job): return {"text": "what was said", "language": "en"}
    def speak(job): return b"a recording of job.text"
    def draw(job): return b"a picture of job.text"

`job.options` is what services.json says for this service and this thing. A service on this machine starts a program. One
elsewhere uses `job.send(path, data, type)`, which is the only way out: it has the key put on by the broker, and the most that
this can cost is set aside before anything leaves."""
import base64, json
from harness_part import Failed

class Trouble(Failed):
    """It didn't work, and why, in words for people. With `paid`, it may have cost all the same."""
    def __init__(self, why, paid=False): super().__init__(why); self.paid = paid

class Answer:
    def __init__(self, data): self.data = data
    def bytes(self): return self.data
    def json(self):
        try: got = json.loads(self.data)
        except ValueError: raise Trouble("its answer isn't JSON") from None
        if not isinstance(got, dict): raise Trouble("its answer isn't an object")
        return got

# What the broker says when a request never got to the provider, so that it can't have cost anything.
NEVER_SENT = ("couldn't connect to the provider", "the provider's name wasn't found", "the provider's name can't be looked up", "looking up the provider's name took too long")

class Job:
    """One thing to do. `cost` is the most it can cost, in dollars, and `paid` is what it did cost as far as anybody knows."""
    def __init__(self, host, service, options, cost, room, mark="", **what):
        self.host, self.service, self.options, self.cost, self.room, self.mark = host, service, options, cost, room, mark; self.paid = 0.0
        self.language, self.languages, self.sound, self.text, self.size, self.pictures = "", [], None, "", "", []
        self.__dict__.update(what)
    def no_wav(self): raise Trouble("this needs ffmpeg, to turn the recording into WAV")
    def recording(self):
        """What was measured, packed for the way: its bytes, its type and how such files end."""
        got = self.sound.packed(self.room) if self.sound.path else None
        return got or (self.came[1], self.came[0], {"audio/ogg": "ogg", "audio/wav": "wav"}[self.came[0]])
    def send(self, path, data, kind):
        s = self.service
        try: r = self.host.fetch(s["url"].rstrip("/") + path, method="POST", secret=s["key"], headers={"content-type": kind}, data=base64.b64encode(data).decode(), bytes=True,
                                 seconds=int(s.get("seconds", 300)), **({"costs": self.cost, "mark": self.mark} if self.cost else {}))
        except Exception as e:
            # Nothing was set aside if there was no room for it. Otherwise nobody knows how far it got.
            if "enough money" in str(e): raise Trouble("the agent has spent what it may today") from None
            self.paid = self.cost; raise Trouble(f"it gave no answer ({e})", True) from None
        body = base64.b64decode(r["data"]); status = r["status"]
        if 200 <= status < 300: self.paid = self.cost; return Answer(body)
        if status < 500 or body.decode("utf-8", "replace").strip() in NEVER_SENT:
            if self.cost: self.host.paid(0)
            why = {401: "it doesn't take the key", 403: "it doesn't take the key", 402: "there is no money left there", 404: "it has no such model or address", 413: "that is too large for it", 429: "it is busy, or there is no money left there"}
            raise Trouble(why.get(status, "it can't be reached" if status >= 500 else f"it refused it ({status})"))
        self.paid = self.cost; raise Trouble(f"it failed ({status})", True)
