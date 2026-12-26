"""`harness part test NAME` runs this in the sandbox. Nothing here needs a network."""
import json
from harness_rehearse import Model

lines = lambda *all_: "".join(json.dumps(l) + "\n" for l in all_)


def think(body):
    said = body["turns"][-1]["text"]
    if said == "busy": return 429, {}, {"retry-after": 3}
    if said == "write": return 200, lines({"call": "write", "id": "1", "with": {"path": "a"}}, {"read": 10, "wrote": 2})
    return 200, lines({"text": "You said: "}, {"text": said}, {"read": 10, "wrote": 2})


with Model({"POST /far/think": think}) as m:
    for stream in (True, False):
        got = m.ask("hello", stream=stream)
        assert (got["text"], got["end"], got["usage"]["prompt_tokens"]) == ("You said: hello", "stop", 10), got
        assert m.ask("write", tools=["write"], stream=stream)["calls"] == [("write", {"path": "a"})]
        busy = m.ask("busy", stream=stream)
        assert (busy["status"], busy["wait"]) == (429, "3"), busy

print("ok")
