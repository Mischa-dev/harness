"""The pretended model refuses what Anthropic's newest models refuse, and nothing else."""
import copy, unittest
from agentbench.strict import Thoughts

TOOLS = [{"name": "a", "input_schema": {}}, {"name": "b", "input_schema": {}}]


class Strict(unittest.TestCase):
    def setUp(self):
        self.t = Thoughts(); self.first = {"system": "be good", "tools": TOOLS, "messages": [{"role": "user", "content": "hello "}]}; thought = self.t.new(self.first, 1)
        self.body = {**self.first, "messages": [{"role": "user", "content": "hello "}, {"role": "assistant", "content": [thought, {"type": "tool_use", "id": "x", "name": "a", "input": {}}]}, {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "x", "content": "ok"}]}]}
    def says(self, change):
        b = copy.deepcopy(self.body); change(b); return self.t.wrong(b)
    def test_as_it_was(self):
        self.assertIsNone(self.t.wrong(self.first)); self.assertIsNone(self.says(lambda b: None))
        self.assertIsNone(self.says(lambda b: (b["tools"].reverse(), b.update(system=[{"type": "text", "text": "be good", "cache_control": {"type": "ephemeral"}}]), b["messages"].__setitem__(0, {"role": "user", "content": [{"type": "text", "text": "hello", "cache_control": {}}]}))))
        self.assertIsNone(self.says(lambda b: b["messages"][1]["content"].pop(0)))
    def test_what_was_before_a_thought_has_to_stay(self):
        for what, change in {"instructions": lambda b: b.update(system="be bad"), "tools": lambda b: b["tools"].pop(), "message": lambda b: b["messages"][0].update(content="bye"), "more": lambda b: b["messages"].insert(0, {"role": "user", "content": "first"}), "words": lambda b: b["messages"][1]["content"][0].update(thinking="hm"), "nobody's": lambda b: b["messages"][1]["content"][0].update(signature="?")}.items():
            with self.subTest(what): self.assertIn("signature", self.says(change))
    def test_a_tool_that_waited_may_come(self):
        self.assertIsNone(self.says(lambda b: b["tools"].append({"name": "c", "defer_loading": True}))); self.assertIn("tools", self.says(lambda b: b["tools"].append({"name": "c"})))
    def test_the_old_ways(self):
        for k, v in {"temperature": 1, "top_p": 1, "thinking": {"type": "enabled", "budget_tokens": 2000}, "tool_choice": {"type": "any"}}.items():
            with self.subTest(k): self.assertIn("supported", self.says(lambda b: b.update({k: v})))
        self.assertIn("prefill", self.says(lambda b: b["messages"].append({"role": "assistant", "content": "{"}))); self.assertIn("tool_result", self.says(lambda b: b["messages"][2].update(content="ok")))


if __name__ == "__main__": unittest.main()
