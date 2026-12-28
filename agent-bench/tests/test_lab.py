"""What a model saw, told the same way for every format. And a swap that doesn't fit is never counted as one that did."""
import json, pathlib, sys, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "lab"))
import flow
import run as lab

TOOL = {"name": "look", "description": "Read a file.", "parameters": {"type": "object"}}


def life(kind, steps):
    """The same life in one of the formats: [(results that are new, taken away, the call that is made or None)] after one question."""
    out, call = [], None
    history = []
    for results, gone, calls, said in steps:
        for i, text in results: history.append(("result", i, text))
        history = [h for h in history if h[0] != "result" or h[1] not in gone]
        if kind == "messages":
            m = [{"role": "user", "content": "Add up 2031-01 to 2031-03."}] + [{"role": "assistant", "content": [{"type": "tool_use", "id": i, "name": "look", "input": {"path": t}}]} if w == "call" else {"role": "user", "content": [{"type": "tool_result", "tool_use_id": i, "content": [{"type": "text", "text": t}]}]} for w, i, t in history]
            ask = {"system": [{"type": "text", "text": "You are ada."}], "tools": [{"name": "look", "description": "Read a file.", "input_schema": {}}], "messages": m}
            got = [{"type": "message_start", "message": {"usage": {}}}] + [e for n, (i, a) in enumerate(calls) for e in ({"type": "content_block_start", "index": n, "content_block": {"type": "tool_use", "id": i, "name": "look", "input": {}}}, {"type": "content_block_delta", "index": n, "delta": {"type": "input_json_delta", "partial_json": json.dumps({"path": a})}})]
            if said: got += [{"type": "content_block_start", "index": 9, "content_block": {"type": "text", "text": ""}}, {"type": "content_block_delta", "index": 9, "delta": {"type": "text_delta", "text": said}}]
        elif kind == "responses":
            ask = {"instructions": "You are ada.", "tools": [{"type": "function", **TOOL}], "input": [{"role": "user", "content": "Add up 2031-01 to 2031-03."}] + [{"type": "function_call", "call_id": i, "name": "look", "arguments": json.dumps({"path": t})} if w == "call" else {"type": "function_call_output", "call_id": i, "output": t} for w, i, t in history]}
            got = [{"type": "response.completed", "response": {"output": [{"type": "function_call", "call_id": i, "name": "look", "arguments": json.dumps({"path": a})} for i, a in calls] + ([{"type": "message", "content": [{"type": "output_text", "text": said}]}] if said else [])}}]
        else:
            ask = {"tools": [{"type": "function", "function": TOOL}], "messages": [{"role": "system", "content": "You are ada."}, {"role": "user", "content": "Add up 2031-01 to 2031-03."}] + [{"role": "assistant", "content": None, "tool_calls": [{"id": i, "function": {"name": "look", "arguments": json.dumps({"path": t})}}]} if w == "call" else {"role": "tool", "tool_call_id": i, "content": t} for w, i, t in history]}
            got = [{"choices": [{"delta": {"tool_calls": [{"index": n, "id": i, "function": {"name": "look", "arguments": json.dumps({"path": a})}}]}}]} for n, (i, a) in enumerate(calls)] + ([{"choices": [{"delta": {"content": said}}]}] if said else [])
        out.append({"kind": kind, "ask": ask, "got": "".join("data: " + json.dumps(e) + "\n\n" for e in got)}); history += [("call", i, a) for i, a in calls]
    return out


def helper(kind, text, says):
    """Somebody without tools who reads for the one who works."""
    ask = {"messages": [{"role": "user", "content": text}], "system": "Answer from the text."} if kind == "messages" else {"instructions": "Answer from the text.", "input": [{"role": "user", "content": text}]} if kind == "responses" else {"messages": [{"role": "system", "content": "Answer from the text."}, {"role": "user", "content": text}]}
    got = {"type": "message", "content": [{"type": "text", "text": says}]} if kind == "messages" else {"output": [{"type": "message", "content": [{"type": "output_text", "text": says}]}]} if kind == "responses" else {"choices": [{"message": {"content": says}}]}
    return {"kind": kind, "ask": ask, "got": json.dumps(got)}


class Flow(unittest.TestCase):
    def test_every_format_tells_the_same_story(self):
        all_ = []
        for kind in ("messages", "responses", "chat"):
            with self.subTest(kind):
                first, second, third = life(kind, [([], [], [("a", "x.json"), ("b", "y.json")], ""), ([("a", "rows 4711 and 815"), ("b", "the sum is right")], [], [("c", "x.json")], ""), ([("c", "[4000 bytes put away]")], ["a"], [], "It is 5526.")])
                f = flow.flow([first, helper(kind, "rows 1234 and 5678, sum 6912", "the sum is right"), second, third]); n = f["numbers"]; all_.append(f)
                self.assertEqual((n["requests"], n["requests of helpers"], n["calls"], n["results"], n["the same call again"]), (3, 1, 3, 3, 1))
                self.assertEqual((n["results retold by a helper"], n["facts that only helpers saw"]), (1, 3))      # 1234, 5678 and 6912 never got to the one who works
                self.assertEqual((n["results that were cut"], n["results taken away later"]), (1, 1))
                self.assertEqual([p["what"] for p in f["places"]], ["retold", "taken away"]); self.assertEqual(f["places"][0]["gone"], ["1234", "5678", "6912"])
                self.assertIn("It is 5526.", flow.story([first, second, third]))
        strip = lambda f: {k: v for k, v in f["numbers"].items() if "about tools" not in k and "longest" not in k}
        self.assertEqual(strip(all_[0]), strip(all_[1])); self.assertEqual(strip(all_[1]), strip(all_[2]))


class Swap(unittest.TestCase):
    def test_only_what_the_harness_says_is_changed(self):
        for kind in ("messages", "responses", "chat"):
            with self.subTest(kind):
                body = life(kind, [([], [], [], "")])[0]["ask"]; before = json.dumps(body)
                new, wrong = lab.swapped(body, [["Read a file.", "Read all of a file."], ["You are ada.", "You are bob."]]); text = json.dumps(new)
                self.assertEqual(wrong, 0); self.assertIn("Read all of a file.", text); self.assertIn("You are bob.", text); self.assertEqual(json.dumps(body), before)
                # What somebody wrote isn't the harness's to change, and a swap that finds nothing is no swap.
                same, wrong = lab.swapped(body, [["Add up", "Forget"]]); self.assertEqual((wrong, json.dumps(same)), (1, before))
    def test_a_sign_test(self):
        self.assertEqual(lab.sign(0, 0), 1.0); self.assertAlmostEqual(lab.sign(6, 0), 0.03125); self.assertEqual(lab.sign(3, 3), 1.0); self.assertEqual(lab.sign(1, 5), lab.sign(5, 1))


if __name__ == "__main__": unittest.main()
