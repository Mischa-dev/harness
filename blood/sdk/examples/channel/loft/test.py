import time, urllib.parse
from harness_rehearse import Channel

there = [{"n": 1, "from": "sam", "calls": "Sam", "text": "hello"}]


def letters(query):
    after = int(urllib.parse.parse_qs(query)["after"][0]); new = [l for l in there if l["n"] > after]
    if not new: time.sleep(0.1)
    return 200, {"letters": new}


once = []
def post(body):
    if body["to"] == "gone": return 404, {}
    if body["to"] == "slow" and not once: once.append(1); return 503, {}
    return 200, {}


with Channel({"GET /loft/letters": letters, "POST /loft/letters": post}) as c:
    got = c.brought()
    assert (got["by"], got["key"], got["say"], got["name"]) == ("here:sam", "1", "hello", "Sam"), got
    c.say("sam", "Hello Sam", files=[("list.txt", b"milk")])
    assert c.sent("POST /loft/letters")["text"] == "Hello Sam"
    assert "list.txt, 4 bytes" in c.sent("POST /loft/letters")["text"] and "arrived" in c.ended()
    c.ask("sam", 7, "write", why="you wanted that")
    assert c.sent("POST /loft/letters")["text"].endswith("Answer: yes 7, or: no 7") and "arrived" in c.ended()
    there += [{"n": 2, "from": "sam", "text": "yes 7"}, {"n": 3, "from": "sam", "text": "/stop"}]
    got = c.brought(); assert (got["answer"], got["yes"]) == (7, True), got
    assert c.brought()["stop"] is True and c.sent("POST /loft/letters")["text"] == "Stopped."
    # One that nobody will ever take is said so, and one that has to wait is sent again, with the same `once`.
    c.say("gone", "x"); assert "404" in c.ended()["why"]
    c.sent("POST /loft/letters")
    c.say("slow", "y"); first = c.sent("POST /loft/letters"); assert "later" in c.ended(), "it didn't say that it waits"
    assert c.sent("POST /loft/letters") == first and "arrived" in c.ended()

print("ok")
