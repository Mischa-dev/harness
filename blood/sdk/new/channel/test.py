"""`harness part test NAME` runs this in the sandbox. Nothing here needs a network."""
import json, time, urllib.parse
from harness_rehearse import Channel

there = [{"id": "1", "from": "sam", "name": "Sam", "text": "hello"}]


def messages(query):
    after = int(urllib.parse.parse_qs(str(query))["after"][0]); new = [m for m in there if int(m["id"]) > after]
    if not new: time.sleep(0.2)
    return 200, {"messages": new}


with Channel({"GET /far/messages": messages, "POST /far/messages": lambda body: (200, {})}) as c:
    got = c.brought()
    assert (got["by"], got["say"]) == ("here:sam", "hello"), got
    c.say("sam", "Hello Sam")
    sent = c.sent("POST /far/messages")
    assert (sent["to"], sent["text"]) == ("sam", "Hello Sam"), sent
    assert "arrived" in c.ended()
    # The same again after it was killed is dropped by the harness, because the key is the same.
    c.kill(); c.start(); there.append({"id": "2", "from": "sam", "text": "again"})
    assert c.brought()["say"] == "again"

print("ok")
