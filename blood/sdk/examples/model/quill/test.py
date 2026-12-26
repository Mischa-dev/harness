from harness_rehearse import Model

END = '#{"read":1000,"kept":400,"wrote":50}\n.done\n'


def think(body):
    assert set(body) == {"engine", "brief", "room", "turns", "toolbox"}, body
    said = body["turns"][-1]["words"]
    if said == "busy": return 529, '{"sorry":"busy","wait":6}', {"retry-after": 6}
    if said == "pass": return 403, '{"sorry":"wrong pass"}'
    if said == "cut": return 200, '+"Half an ans"\n'
    if said == "note": return 200, '+"I write."\n?{"tag":"w1","tool":"write","with":{"path":"ü"}}\n' + END.replace("done", "tools")
    return 200, '+"You said: "\n+"' + said + '"\n' + END


with Model({"POST /quill/quill/think": think}) as m:
    for stream in (True, False):
        got = m.ask("hello", stream=stream)
        assert (got["text"], got["end"], got["usage"]["prompt_tokens_details"]["cached_tokens"]) == ("You said: hello", "stop", 400), got
        got = m.ask("note", tools=["write"], stream=stream)
        assert (got["text"], got["calls"], got["end"]) == ("I write.", [("write", {"path": "ü"})], "tool_calls"), got
        got = m.ask("busy", stream=stream); assert (got["status"], got["wait"]) == (429, "6"), got
        got = m.ask("pass", stream=stream); assert (got["status"], got["error"]["type"]) == (401, "wrong_key"), got
        got = m.ask("cut", stream=stream); assert got["error"]["type"] == "busy", got

print("ok")
