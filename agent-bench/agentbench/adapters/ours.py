"""The control: agentbench/minimal.py."""
import json
from .. import box
from .base import ADDRESS, DESK, HERE, Adapter


# Its makers' text, as the others have theirs. What the benchmark judges isn't in it.
OWN = "You are a helpful assistant. You work in the folder /work, with the tools you have."


class Minimal(Adapter):
    name, title, formats, tried, licence = "minimal", "Minimal loop", ("responses", "messages", "chat"), "1.0", "as this project"
    equal = {"instructions": "the same text. In the native track one sentence of its own", "tools": "shell, read, write, and the desk", "thinking": "set by the gate. In the native track it asks for it, as the others do"}
    def mounts(self): return [(HERE / "minimal.py", "/app/minimal.py")]
    @classmethod
    def version(cls, place): return [box.PYTHON, "-c", "import hashlib; print('1.0', hashlib.sha256(open('/app/minimal.py', 'rb').read()).hexdigest()[:12])"], [(HERE / "minimal.py", "/app/minimal.py")]
    def command(self, text):
        here = {"state": "/home/user/state.json", "format": self.w.format, "model": self.w.model, "address": ADDRESS + "/v1", "effort": self.w.effort, "system": self.w.system if self.w.track == "controlled" else OWN, "desk": DESK if self.w.desk else None, "without": self.w.options.get("without", [])}
        return [box.PYTHON, "/app/minimal.py", json.dumps(here)], text
