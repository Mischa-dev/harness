#!/usr/bin/env python3
"""An agent inside a Python program, with tools written in Python: embedded.py FOLDER NAME WORDS...

FOLDER is a home made by `harness init`, with its broker running (`bin/broker FOLDER/broker.settings`).
The library is bin/libharness.so. Any language that can call C does the same: bin/harness.h."""
import ctypes, json, os, sys

BYTES = ctypes.POINTER(ctypes.c_uint8)
# context, name, arguments, key, out. Each text comes as its address and its length.
CALL = ctypes.CFUNCTYPE(ctypes.c_int64, ctypes.c_uint64, *[BYTES, ctypes.c_size_t] * 4)

class Agent:
    """Its folder is all there is of it between two calls, so making one costs nothing."""

    def __init__(self, folder, name, library=os.path.dirname(os.path.abspath(__file__)) + "/../bin/libharness.so"):
        self.where, self.tools = [folder, name], {}
        self.live = ctypes.CDLL(library).harness_live
        self.live.restype = ctypes.c_int64
        self.call = CALL(self._call)  # Kept, or Python would free it while C still has its address.

    def tool(self, may, **parameters):
        """Makes a function a tool. It may `read`, `act`, or has to `ask` its owner first."""
        def add(f):
            schema = {"type": "object", "properties": parameters, "required": list(parameters)}
            self.tools[f.__name__] = (f, {"name": f.__name__, "description": f.__doc__, "parameters": schema, "may": may})
            return f
        return add

    def _call(self, _context, name, name_len, arguments, arguments_len, key, key_len, out, room):
        good = True
        try: said = str(self.tools[bytes(name[:name_len]).decode()][0](**json.loads(bytes(arguments[:arguments_len]))))
        except Exception as e: good, said = False, f"{type(e).__name__}: {e}"
        said = said.encode()[:room]
        ctypes.memmove(out, said, len(said))
        return len(said) if good else -max(len(said), 1)

    def __call__(self, **line):
        """Tells it something, such as say="hello" or answer=7, yes=True, and gives what it did. With
        nothing to tell, it looks whether a reminder is due."""
        texts = [t.encode() for t in [*self.where, json.dumps(line) if line else "", json.dumps([t[1] for t in self.tools.values()])]]
        out = ctypes.create_string_buffer(1 << 20)
        size = self.live(*[x for t in texts for x in (t, ctypes.c_size_t(len(t)))], ctypes.cast(self.call, ctypes.c_void_p), ctypes.c_uint64(0), out, ctypes.c_size_t(len(out)))
        if size == 0: raise RuntimeError("the library broke off. What was done is in the log")
        did = [json.loads(l) for l in out.raw[:min(abs(size), len(out))].decode(errors="replace").splitlines()]
        if size < 0: raise RuntimeError(did[0]["trouble"])
        return did

if __name__ == "__main__":
    agent = Agent(*sys.argv[1:3])

    @agent.tool("read")
    def stock():
        "What is in the store room."
        return "flour: 3 bags. yeast: none."

    @agent.tool("ask", item={"type": "string"}, count={"type": "integer"})
    def order(item, count):
        "Order something from the supplier."
        return f"Ordered {count} of {item}."

    for did in agent(say=" ".join(sys.argv[3:])):
        if "said" in did: print(did["said"])
        while "needs_yes" in did:
            yes = input(f"{did['tool']} {did['with']}? [y/n] ") == "y"
            did = next((d for d in agent(answer=did["needs_yes"], yes=yes) if "said" in d), {})
            if did: print(did["said"])
