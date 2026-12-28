"""Write a part of the harness in Python. This one file is all there is to it: keep it beside your program.

    from harness_part import part, tool, serve

    part(about="Greets people.")

    @tool("greet", "Says hello to someone", {"who": "string who to greet"})
    def greet(input, host):
        return f"Hello {input['who']}."

    serve()

docs/parts.md says what each of these does. What you print goes to `harness part log NAME`.
"""
import inspect, json, os, sys, traceback

__all__ = ["part", "tool", "command", "every", "on", "section", "recall", "loop", "host", "serve", "Failed"]

# The lines to the harness go out here, and nothing else may. So printing goes to the error output.
_out = os.fdopen(os.dup(1), "wb", buffering=0)
_in = os.fdopen(os.dup(0), "rb")
os.dup2(2, 1)
sys.stdout = sys.stderr
with open(os.devnull) as _nothing: os.dup2(_nothing.fileno(), 0)

MOMENTS = ("arrive", "turn", "ask", "call", "result", "settle", "forget")
_me = {"about": {}, "sections": [], "tools": {}, "commands": {}, "routines": {}, "on": {}, "recall": None, "loop": None}


class Failed(Exception):
    """The harness said no, or what you asked for went wrong. You can catch it and go on."""


class Stopped(BaseException):
    """This play is over: it waits for something, or the owner said stop. Let it pass. A job starts again from its
    beginning later, and gets what it had asked for before."""


class Answer(dict):
    """An object from the harness. `r.text` is the same as `r["text"]`."""
    def __getattr__(self, name):
        try: return self[name]
        except KeyError: raise AttributeError(name) from None
    def json(self): return json.loads(self["text"])


def _need(ok, what):
    if not ok: raise TypeError(what)

def part(about="", needs=None, **more): _me["about"] = {"about": about, "needs": needs or {}, **more}

def _later(keep, run):
    """Works as a decorator, and with the function as the last argument."""
    if run is None: return lambda f: _later(keep, f)
    _need(callable(run), "this takes a function")
    keep(run)
    return run

def tool(name, description, inputs=None, run=None, *, reads=False, replaces=False, ask=None):
    shape = _schema(name, inputs or {})
    _need(name not in _me["tools"], f"there are two tools called `{name}`")
    def keep(f): _me["tools"][name] = {"description": description, "inputs": shape, "run": f, "reads": reads, "replaces": replaces, "ask": ask}
    return _later(keep, run)

def command(name, about, run=None):
    _need(name not in _me["commands"], f"there are two commands called `{name}`")
    return _later(lambda f: _me["commands"].update({name: (about, f)}), run)
def every(when, name, run=None): return _later(lambda f: _me["routines"].update({name: (str(when), f)}), run)
def section(text): _me["sections"].append(str(text))
def recall(run): return _later(lambda f: _me.update(recall=f), run)
def loop(run): return _later(lambda f: _me.update(loop=f), run)

def on(moment, run=None):
    _need(moment in MOMENTS, f"there is no moment called `{moment}`. There are arrive, turn, ask, call, result, settle and forget")
    return _later(lambda f: _me["on"].setdefault(moment, []).append(f), run)

def _schema(tool, inputs):
    """`{"who": "string who it is", "loud?": "boolean", "size": ["s", "m"]}`, or a JSON schema as it is."""
    if inputs.get("type") == "object" and isinstance(inputs.get("properties"), dict): return inputs
    properties, required = {}, []
    for key, given in inputs.items():
        name = key[:-1] if key.endswith("?") else key
        if isinstance(given, str):
            kind, _, what = given.partition(" ")
            one = kind[:-2] if kind.endswith("[]") else kind
            _need(one in ("string", "number", "integer", "boolean", "object"),
                  f'the input `{name}` of `{tool}` has no type I know. Write "string", "number", "integer", "boolean", "object" or "string[]", and then what it is')
            properties[name] = {"type": "array", "items": {"type": one}} if one != kind else {"type": kind}
            if what: properties[name]["description"] = what
        elif isinstance(given, (list, tuple)): properties[name] = {"type": "string", "enum": list(given)}
        else: properties[name] = given
        if name == key: required.append(name)
    return {"type": "object", "properties": properties, "required": required}


def _say(line):
    data = json.dumps(line, separators=(",", ":"), allow_nan=False).encode() + b"\n"
    while data: data = data[_out.write(data):]

def _hear():
    line = _in.readline()
    if not line: os._exit(0)  # The harness is gone, or has no more use of this program.
    return json.loads(line, object_hook=Answer)

class Host:
    """What a part may ask for. docs/parts.md says when each of these works."""
    def __init__(self): self.config, self._stopped, self._playing = Answer(), None, False

    def _ask(self, op, **more):
        if self._stopped: raise Stopped(self._stopped)
        _need(self._playing, "`host` works only inside the functions of a part, not while its file is read")
        _say({"ask": {"op": op, **more}})
        got = _hear()
        if "stop" in got:
            self._stopped = got["stop"]
            raise Stopped(self._stopped)
        if "failed" in got: raise Failed(got["failed"])
        return got.get("given")

    def call(self, name, args=None): return self._ask("call", name=name, args=args or {})
    def run(self, calls):
        """Several tools at once. It takes what a model wants, and gives a message with all results."""
        all = [{"id": "", "name": c[0], "args": (c[1] if len(c) > 1 else None) or {}} if isinstance(c, (list, tuple))
               else {"id": c.get("id", ""), "name": c["name"], "args": c.get("args") or {}} for c in calls]
        return self._ask("run", calls=all)
    def fetch(self, url, **more): return self._ask("fetch", url=url, **more)
    def fetch_all(self, asks): return self._ask("fetch", all=[{"url": a} if isinstance(a, str) else a for a in asks])
    def ask(self, question=None, **more):
        if isinstance(question, str): more = {"messages": [question], **more}
        elif isinstance(question, list): more = {"messages": question, **more}
        elif question: more = {**question, **more}
        if isinstance(more.get("tools"), (list, tuple)):
            more["tools"] = [t if isinstance(t, str) else {"name": t["name"], "description": t.get("description", ""), "parameters": t.get("parameters") or _schema(t["name"], t.get("inputs") or {})} for t in more["tools"]]
        return self._ask("ask", **more)
    def get(self, key): return self._ask("get", key=key)
    def set(self, key, value): self._ask("set", key=key, value=value)
    def remove(self, key): self._ask("set", key=key, value=None)
    def keys(self): return self._ask("keys")
    def now(self): return self._ask("now")
    def random(self): return self._ask("random")
    def say(self, text, to="owner"): return self.call("say", {"to": to, "text": str(text)})
    def wake(self, text): self._ask("wake", text=str(text))
    def recall(self, words): return self.call("recall", {"words": words})
    def file(self, id): return self._ask("file", id=id)
    def give(self, data): return self._ask("give", data=data)
    def beside(self, id): self._ask("beside", id=id)
    def paid(self, cost): self._ask("paid", cost=cost)
    def look(self, what, most=20): return self._ask("look", what=what, most=most)
    def sleep(self, minutes): self.until(self.now() + minutes * 60_000)
    def until(self, at): self._ask("until", at=int(at))
    def start(self, task, changes=()): return self._ask("start", task=task, changes=list(changes))
    def wait(self, worker): return self._ask("wait", worker=worker)
    def wait_any(self, workers):
        """Waits for whichever is done first: `r.worker` and its `r.report`."""
        return self._ask("wait", any=list(workers))
    def news(self):
        """What arrived for this turn since the last time. Only in a loop."""
        return self._ask("news")
    def work(self, task, changes=()): return self.wait(self.start(task, changes))

host = Host()


def _call(run, *given):
    """A function that has no use of the last things it is given needn't name them."""
    try: kinds = [p.kind for p in inspect.signature(run).parameters.values()]
    except (TypeError, ValueError): return run(*given)
    if inspect.Parameter.VAR_POSITIONAL not in kinds:
        given = given[:sum(k in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD) for k in kinds)]
    return run(*given)

def _text(v): return None if v is None or v is False else str(v)

def _describe():
    return {
        "about": _me["about"], "sections": _me["sections"], "on": list(_me["on"]), "recall": bool(_me["recall"]), "loop": bool(_me["loop"]),
        "tools": [{"name": n, "description": t["description"], "inputs": t["inputs"], "reads": t["reads"], "replaces": t["replaces"], "asks": t["ask"] is not None}
                  for n, t in _me["tools"].items()],
        "commands": [{"name": n, "about": str(c[0])} for n, c in _me["commands"].items()],
        "routines": [{"name": n, "when": r[0]} for n, r in _me["routines"].items()],
    }

def _play(what, name, input):
    if what == "describe": return _describe()
    if what == "tool": return _call(_me["tools"][name]["run"], input, host)
    if what == "asks":
        ask = _me["tools"][name]["ask"]
        why = _call(ask, input, host) if callable(ask) else ask
        return why if isinstance(why, list) else _text(why)
    if what in ("command", "every") and name not in _me["commands" if what == "command" else "routines"]: raise Failed(f"`{name}` isn't on any more")
    if what == "command": return _call(_me["commands"][name][1], input, host)
    if what == "every": return _call(_me["routines"][name][1], host)
    if what in ("recall", "loop"): return _call(_me[what], input, host)
    all = _me["on"].get(name, [])
    if name == "call":
        for f in all:
            r = _call(f, input, host)
            if r:
                _need(r.get("refuse") or r.get("ask"), 'on("call") may return {"refuse": "why"} or {"ask": "why"}, or nothing to let it pass')
                return r
        return None
    if name in ("arrive", "ask"):
        changed = False
        for f in all:
            r = _call(f, input, host)
            if r and r.get("drop"): return r
            if r: changed = True; input.update(r)
        return input if changed else None
    if name == "result":
        changed = None
        for f in all:
            r = _call(f, input, host)
            if r is not None: changed = input["text"] = r if isinstance(r, str) else json.dumps(r)
        return changed
    return "\n\n".join(filter(None, (_text(_call(f, input, host)) for f in all))) or None

def _problem(e):
    """What went wrong, and the last line of the part's own that led there."""
    out = {"error": str(e) if isinstance(e, Failed) else f"{type(e).__name__}: {e}"}
    if isinstance(e, SyntaxError) and e.filename: return {**out, "line": e.lineno or 0, "file": os.path.basename(e.filename)}
    here = os.path.dirname(os.path.abspath(__file__))
    for frame in reversed(traceback.extract_tb(e.__traceback__)):
        if frame.filename != __file__ and os.path.abspath(frame.filename).startswith(here + os.sep):
            return {**out, "line": frame.lineno, "file": os.path.relpath(frame.filename, here)}
    return out

def _broken(kind, e, trace):
    """The part failed before it got to serve(). The harness has asked what it is, and gets this."""
    traceback.print_exception(kind, e, trace)
    if isinstance(e, Exception): _say(_problem(e))

sys.excepthook = _broken

def serve():
    """Answers the harness until it has no more use of this program. Call it last."""
    while True:
        play = _hear()
        host.config, host._stopped, host._playing = play.get("config") or Answer(), None, play["play"] != "describe"
        try: end = {"done": _play(play["play"], play.get("name"), play.get("input"))}
        except Stopped: end = {"done": None}
        except Exception as e:
            if not isinstance(e, Failed): traceback.print_exc()
            end = _problem(e)
        host._playing = False
        sys.stderr.flush()
        try: _say(end)
        except (TypeError, ValueError) as e: _say({"error": f"what it returned can't be JSON: {e}"})
