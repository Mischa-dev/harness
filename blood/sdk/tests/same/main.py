import os, sys
from harness_part import *

part(about="The same", needs={"tools": ["look"], "model": True})
section("Always this.")
print("this is for the log")
os.system("echo and this too")

@tool("all", "Uses everything", {"who": "string who it is", "loud?": "boolean", "size": ["s", "m"], "all?": "string[]"}, reads=True, ask=lambda i, h: "sure?" if i["who"] == "Bo" else None)
def all_(input, host):
    host.call("look", {"path": "x"}); host.run([{"id": "1", "name": "look", "args": {"path": "y"}}])
    host.fetch("https://a.example.com/", method="POST", headers={"x-a": "1"}, body={"b": [1, 2.5, None, "é\n"]}, secret="k")
    host.ask("what?"); host.ask({"messages": ["a"], "tools": True}); host.get("k"); host.set("k", {"a": 1}); host.remove("k"); host.keys()
    host.fetch("https://a.example.com/", method="POST", secret="k", data="aGk=", seconds=300, costs=0.5, mark="m"); host.paid(0.25); host.give("aGk="); host.beside("attached:ab12"); host.random(); host.say("hi"); host.wake("up"); host.recall("words"); host.look("due", 5); host.sleep(2); host.start("dig", ["a"]); host.wait(7)
    host.ask({"messages": ["a"], "tools": ["look", {"name": "own", "description": "Mine", "inputs": {"x": "string"}}], "model": "deep"}); host.wait_any([7, 8]); host.news()
    host.fetch_all(["https://a.example.com/", {"url": "https://b.example.com/", "headers": {"x-a": "1"}}])
    return {"config": host.config, "who": input["who"]}

@tool("catch", "", {})
def catch(input, host):
    try: host.call("look")
    except Failed as e: return f"it said: {e}"

@tool("broken", "", {})
def broken(input, host): return input["none"]["of"]

@command("wait", "Waits")
def wait(words, host):
    host.sleep(1)
    return "awake"

@every(60, "tick")
def tick(host): return f"it is {host.now()}"

@on("call")
def first(c, host): return {"refuse": "no"} if c["name"] == "write" else None
@on("call")
def second(c, host): return {"ask": "b?"} if c["name"] == "buy" else None
@on("result")
def one(r, host): return r["text"] + "1"
@on("result")
def two(r, host): return r["text"] + "2" if r["name"] == "both" else None
@on("arrive")
def urgent(m, host): return {"urgent": True} if "now" in m["text"] else None
@on("arrive")
def drop(m, host): return {"drop": True} if "SALE" in m["text"] else None
@on("turn")
def a(t, host): return "a"
@on("turn")
def b(t, host): return "b" if t["text"] else None
@recall
def know(about, host): return f"all about {about['text']}"
@loop
def turn(t, host): return t["text"].upper()

serve()
