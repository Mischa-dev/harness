"""An agent inside a Python program. Nothing else runs for it: no server, no thread, no process.

    from harness_agent import Agent

    agent = Agent("/home/me/harness", "ada")

    @agent.tool("ask", item={"type": "string"}, count={"type": "integer"})
    def order(item, count):
        "Order something from the supplier."
        return supplier.order(item, count)

    for did in agent(say="Is anything running out?"): print(did)

The folder is a home made by `harness init`, with its broker running: `broker FOLDER/broker.settings`. This file
needs `libharness.so`, which any language that can call C can use in the same way. See docs/building.md.
"""
import ctypes, inspect, json, os

__all__ = ["Agent", "Trouble"]

BYTES = ctypes.POINTER(ctypes.c_uint8)
# context, name, arguments, key, out. Each text comes as its address and its length.
CALL = ctypes.CFUNCTYPE(ctypes.c_int64, ctypes.c_uint64, *[BYTES, ctypes.c_size_t] * 4)
HERE = os.path.dirname(os.path.abspath(__file__))


class Trouble(RuntimeError):
    """The agent can't live at all: it is awake elsewhere, or something in its folder is wrong."""


def library():
    """HARNESS_LIBRARY, or the one beside this file or where `make` puts it."""
    for p in (os.environ.get("HARNESS_LIBRARY"), HERE + "/libharness.so", HERE + "/../../libharness.so", HERE + "/../../bin/libharness.so"):
        if p and os.path.exists(p): return p
    raise Trouble("there is no libharness.so. Say where it is in HARNESS_LIBRARY")


class Agent:
    """Its folder is all there is of it between two calls, so making one of these costs nothing.

    Many can be of one kind: `desk:4711` and `desk:4712` have what `agents/desk` says, and lives of their own."""

    def __init__(self, folder, name, lib=None):
        self.where, self.tools, self.ear, self.broke = [str(folder), name], {}, None, None
        self.live = ctypes.CDLL(lib or library()).harness_live
        self.live.restype = ctypes.c_int64
        self.call = CALL(self._call)  # Kept, or Python would free it while C still has its address.

    def tool(self, may, **parameters):
        """Makes a function a tool. It may `read`, `act`, or has to `ask` first. What it does is its docstring.

        If the function has an argument `key`, it gets a text that is the same should this very call ever be made
        again, after a crash. Whoever does the work can use it to do it once."""
        def add(f):
            schema = {"type": "object", "properties": parameters, "required": list(parameters)}
            self.tools[f.__name__] = (f, {"name": f.__name__, "description": f.__doc__ or "", "parameters": schema, "may": may}, "key" in inspect.signature(f).parameters and "key" not in parameters)
            return f
        return add

    def hears(self, f):
        """Has `f` hear each line as it happens, as an object, and the words of an answer as they come. If it gives True, the
        agent stops: nothing more is asked or done, and what it had begun is in the log.

            @agent.hears
            def shown(did): print(did.get("words", ""), end="", flush=True); return cancelled.is_set()"""
        self.ear = f; return f

    def _call(self, _context, name, name_len, arguments, arguments_len, key, key_len, out, room):
        good = True
        if bytes(name[:name_len]) == b"hears":
            # Whoever listens badly can't be told so in an answer. It is raised once the agent is still.
            try: return int(bool(self.ear(json.loads(bytes(arguments[:arguments_len])))))
            except BaseException as e: self.broke = e; return 1
        try:
            f, _, keyed = self.tools[bytes(name[:name_len]).decode()]
            said = str(f(**json.loads(bytes(arguments[:arguments_len])), **({"key": bytes(key[:key_len]).decode()} if keyed else {})))
        except Exception as e: good, said = False, f"{type(e).__name__}: {e}"
        said = said.encode()[:room]
        ctypes.memmove(out, said, len(said))
        return len(said) if good else -max(len(said), 1)

    def __call__(self, **line):
        """Tells it something, such as `say="hello"` or `answer=7, yes=True`, and gives what it did, as a list of
        objects. With nothing to tell, it looks whether a reminder is due. The last one has `wake_at`: when to call again
        for one, in Unix milliseconds, or 0. With `key="..."` the same thing told twice counts once."""
        texts = [t.encode() for t in [*self.where, json.dumps(line) if line else "", json.dumps([t[1] for t in self.tools.values()] + ([{"name": "hears", "may": "hear"}] if self.ear else []))]]
        out = ctypes.create_string_buffer(1 << 20)
        size = self.live(*[x for t in texts for x in (t, ctypes.c_size_t(len(t)))], ctypes.cast(self.call, ctypes.c_void_p), ctypes.c_uint64(0), out, ctypes.c_size_t(len(out)))
        if self.broke: e, self.broke = self.broke, None; raise e
        if size == 0: raise Trouble("the library broke off. What was done is in the log")
        did = [json.loads(l) for l in out.raw[:min(abs(size), len(out))].decode(errors="replace").splitlines()]
        if size < 0: raise Trouble(did[0]["trouble"])
        return did
