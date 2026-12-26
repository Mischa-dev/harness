#!/usr/bin/env python3
"""The SDK for channels and for models, without a harness and without a sandbox: what the first ones and the examples say, and what the harness hears
when a model does something odd."""
import json, os, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__)); SDK = os.path.dirname(HERE); sys.path.insert(0, SDK + "/python")
from harness_rehearse import Channel, Model

ODD = r'''
import time
from harness_model import *
m = Model()
@m.answers
def think(a):
    w = a.messages[-1].text
    if w == "all": return "a whole text"
    if w == "nothing": return None
    if w == "list": return ["one ", "two", Usage(5, 2)]
    if w == "busy": raise Busy(7, "later please")
    if w == "never": raise Refused("I won't")
    if w == "long": raise Refused("too much", "context_length_exceeded")
    if w == "key": raise Refused("who are you", key=True)
    if w == "broken": return 1 / 0
    if w == "half": return half()
    if w == "full": return ["to the end", Full()]
    if w == "seen": return repr([(s.role, s.text, s.calls, s.of, len(s.pictures)) for s in a.messages[:-1]]) + a.system + str(a.limit) + a.tools[0]["name"]
    return [Call("1", "look", {"a": 1}), Call("2", "look", {"a": "ü"}), Usage(10, 3, 4)]
def half():
    yield "half"
    raise Busy(3)
m.run()
'''

HEARS = r'''
import base64
from harness_channel import Channel, Later, Never, Refused
c, n = Channel(), [0]
@c.listens
def hear():
    n[0] += 1
    if n[0] == 1:
        c.bring("sam", "1", "with a file", at="room/7", place="The room", optional=True, files=[{"name": "a.txt", "data": base64.b64encode(b"hi").decode()}])
        c.bring("sam", "2", "/stop"); c.answer("sam", None, 7, True)
    import time; time.sleep(1000)
tried = [0]
@c.speaks
def send(m):
    if m.text == "Stopped.": return
    if m.to == "gone": raise Never("nobody is there")
    if m.file:
        assert open(m.file["path"], "rb").read() == b"\x00\x01"; return
    if m.text == "once more" and not tried[0]: tried[0] = 1; raise Later("just now", 0.1)
c.run()
'''

def in_folder(what, *files):
    room = tempfile.mkdtemp(); open(room + "/main.py", "w").write(what)
    for f in files: shutil.copy(f"{SDK}/python/{f}", room)
    return room

def main():
    for kind, lib in (("channel", "harness_channel.py"), ("model", "harness_model.py")):
        for at in (f"{SDK}/new/{kind}", *(f"{SDK}/examples/{kind}/{e}" for e in sorted(os.listdir(f"{SDK}/examples/{kind}")))):
            with tempfile.TemporaryDirectory() as room:
                there = shutil.copytree(at, room + "/it"); [shutil.copy(f"{SDK}/python/{f}", there) for f in (lib, "harness_rehearse.py")]
                out = subprocess.run([sys.executable, "test.py"], cwd=there, capture_output=True, text=True, timeout=120); assert out.returncode == 0 and "\nok\n" in "\n" + out.stdout, (at, out.stdout, out.stderr)
    room = in_folder(ODD, "harness_model.py")
    with Model(run=[room + "/main.py"]) as m:
        for stream in (True, False):
            def ask(w, **more): return m.ask(w, tools=["look"], stream=stream, **more)
            assert ask("all")["text"] == "a whole text" and ask("nothing")["text"] == "" and ask("list")["text"] == "one two" and ask("full")["end"] == "length"
            got = ask("tools"); assert got["calls"] == [("look", {"a": 1}), ("look", {"a": "ü"})] and got["end"] == "tool_calls" and got["usage"]["prompt_tokens_details"] == {"cached_tokens": 4}, got
            for w, status, kind in (("busy", 429, "busy"), ("never", 400, "refused"), ("long", 400, "context_length_exceeded"), ("key", 401, "wrong_key"), ("broken", 502, "failed")): got = ask(w); assert (got["status"], got["error"]["type"]) == (status, kind), got
            assert ask("busy")["wait"] == "7"; got = ask("half"); assert got["error"]["type"] == "busy" and got["end"] is None and got["status"] == (200 if stream else 429), got
            before = [{"role": "user", "content": [{"type": "text", "text": "look"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AA=="}}]},
                      {"role": "assistant", "content": None, "tool_calls": [{"id": "9", "type": "function", "function": {"name": "look", "arguments": "{\"b\":2}"}}]}, {"role": "tool", "tool_call_id": "9", "content": "it is red"}]
            got = ask("seen", before=before)["text"]; assert "('user', 'look', [], '', 1)" in got and "{'b': 2}" in got and "('tool', 'it is red', [], '9', 0)" in got and got.endswith("You are Ada.1000look"), got
    shutil.rmtree(room); room = in_folder(HEARS, "harness_channel.py")
    with Channel(run=[room + "/main.py"]) as c:
        got = c.brought(); assert got["at"] == "here:room/7" and got["in"] == "The room" and got["optional"] and got["files"] == [{"name": "a.txt", "data": "aGk="}], got
        got = c.brought(); assert got["stop"] and got["key"] == "2", got
        got = c.brought(); assert got["answer"] == 7 and got["yes"] is True, got
        one, two = c.say("gone", "hello"), c.say("sam", "once more", [("b.bin", b"\x00\x01")])
        got = c.ended(); assert got == {"lost": one, "why": "nobody is there"}, got
        got = c.ended(); assert got["later"] == two and "just now" in got["why"], got
        assert c.ended() == {"arrived": two}
    shutil.rmtree(room); print("ok")

if __name__ == "__main__": main()
