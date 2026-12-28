"""Counting and limits. Every request here goes through a real socket, to a provider that is a small server in this file."""
import http.client, http.server, json, pathlib, socket, socketserver, subprocess, sys, tempfile, threading, unittest
from unittest import mock
from agentbench import pretend, tasks
from agentbench.adapters import ADAPTERS
from agentbench.adapters.base import Wish
from agentbench.world import Use
from agentbench.gate import EXTRA, KNOWN, MARGIN, OUT, Broke, Gate, Purse, Upstream, cost, down, most, thinks, too_cheap, unbounded, usage_of

PRICE = {"in": 1.0, "cached": 0.1, "written": 1.25, "out": 10.0}; LIMITS = {"dollars": 1.0, "calls": 5, "tokens": 1_000_000, "minutes": 1, "output": 100, "window": 1000}
sse = lambda *es: b"".join(b"data: " + json.dumps(e).encode() + b"\n\n" for e in es)


class Provider(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    def __init__(self, answers):
        self.answers, self.asked = answers, []; me = self
        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); me.asked.append((self.path, body, dict(self.headers))); a = me.answers[min(len(me.asked), len(me.answers)) - 1]
                if a is None: self.connection.close(); return
                self.send_response(a[0]); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(a[1]) + (a[2] if len(a) > 2 else 0))); self.end_headers(); self.wfile.write(a[1])
        super().__init__(("127.0.0.1", 0), H); threading.Thread(target=self.serve_forever, daemon=True).start()
    @property
    def address(self): return f"http://127.0.0.1:{self.server_port}/v1"


class Client(http.client.HTTPConnection):
    def __init__(self, path): super().__init__("gate"); self.path = path
    def connect(self): self.sock = socket.socket(socket.AF_UNIX); self.sock.connect(self.path)
def ask(path, where="/v1/chat/completions", **body):
    c = Client(path); c.request("POST", where, json.dumps({"model": "m", "messages": [{"role": "user", "content": "hello"}], **body})); r = c.getresponse(); got = r.status, r.read(); c.close(); return got


SPEND = """import os, sys; sys.path.insert(0, sys.argv[1]); from agentbench.gate import Broke, Purse
p = Purse(sys.argv[2], 1.0); got = 0
for i in range(40):
    try: p.hold(f"{os.getpid()}-{i}", 0.01); p.settle(f"{os.getpid()}-{i}", 0.01); got += 1
    except Broke: pass
sys.exit(got)"""


class Counting(unittest.TestCase):
    def test_how_much_was_asked_for(self):
        for kind, body, want in (("chat", {"reasoning_effort": "low"}, "low"), ("responses", {"reasoning": {"effort": "low", "summary": None}}, "low"), ("messages", {"output_config": {"effort": "low"}, "thinking": {"type": "adaptive"}}, "low"),
                                 ("messages", {"thinking": {"type": "disabled"}}, "disabled"), ("chat", {}, None), ("responses", {"reasoning": None}, None), ("messages", {"thinking": {"type": "adaptive"}}, None)):
            with self.subTest(body): self.assertEqual(thinks(kind, body), want)
    def test_three_formats(self):
        chat = {"choices": [], "usage": {"prompt_tokens": 100, "completion_tokens": 7, "prompt_tokens_details": {"cached_tokens": 60}}}
        answer = {"usage": {"input_tokens": 100, "output_tokens": 7, "input_tokens_details": {"cached_tokens": 60}}}
        said = {"usage": {"input_tokens": 40, "cache_read_input_tokens": 60, "cache_creation_input_tokens": 0, "output_tokens": 7}}
        want = {"in": 40, "cached": 60, "written": 0, "out": 7}
        for kind, raw in (("chat", json.dumps(chat).encode()), ("chat", sse({"choices": [{"delta": {"content": "x"}}]}, chat)), ("responses", json.dumps(answer).encode()), ("responses", sse({"type": "response.completed", "response": answer})), ("messages", json.dumps(said).encode()),
                          ("messages", sse({"type": "message_start", "message": {"usage": {**said["usage"], "output_tokens": 1}}}, {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 7}}))):
            with self.subTest(kind): self.assertEqual(usage_of(raw, kind), (want, False))
        self.assertAlmostEqual(cost(want, PRICE), (40 + 6 + 70) / 1e6)
    def test_a_long_request_costs_more(self):
        long = {**PRICE, "over": 100, "more_in": 5.0, "more_out": 2.0}; use = lambda a, b, c: {"in": a, "cached": b, "written": c, "out": 7}
        self.assertAlmostEqual(cost(use(40, 60, 0), long), (40 + 6 + 70) / 1e6); self.assertAlmostEqual(cost(use(40, 60, 1), long), (5 * (40 + 6 + 1.25) + 2 * 70) / 1e6); self.assertAlmostEqual(cost(use(0, 101, 0), long), (5 * 10.1 + 2 * 70) / 1e6)
    def test_what_is_not_said_is_not_nothing(self):
        self.assertIsNone(usage_of(sse({"choices": [{"delta": {"content": "x"}}]}), "chat")[0]); self.assertIsNone(usage_of(sse({"type": "message_start", "message": {"usage": {"input_tokens": 3, "output_tokens": 1}}}), "messages")[0])
    def test_what_cannot_be_is_not_said(self):
        """A number below nothing would give the purse money back, and one that is none would stop the counting."""
        for bad in ('{"input_tokens": -1000000, "output_tokens": 5}', '{"input_tokens": NaN, "output_tokens": 5}', '{"input_tokens": 1e999, "output_tokens": 5}', '{"input_tokens": "many", "output_tokens": 5}', '{"input_tokens": 1.5, "output_tokens": 5}'):
            with self.subTest(bad): self.assertIsNone(usage_of(b'{"usage": ' + bad.encode() + b'}', "messages")[0])
        self.assertIsNone(usage_of(b'{"usage": {"prompt_tokens": 5, "completion_tokens": 1, "prompt_tokens_details": {"cached_tokens": 9}}}', "chat")[0])
    def test_the_last_word_takes_nothing_back(self):
        start = {"type": "message_start", "message": {"usage": {"input_tokens": 5000, "cache_read_input_tokens": 70, "output_tokens": 1}}}
        self.assertEqual(usage_of(sse(start, {"type": "message_delta", "usage": {"input_tokens": 0, "output_tokens": 7}}), "messages")[0], {"in": 5000, "cached": 70, "written": 0, "out": 7})
        self.assertIsNone(usage_of(sse(start) + b'data: {"type": "message_delta", "usage": {"output_tok', "messages")[0], "it broke off in the middle of the last word")
        self.assertEqual(usage_of(b'{"usage": {"input_tokens": 1, "output_tokens": 1, "cache_creation": {"ephemeral_1h_input_tokens": 100, "ephemeral_5m_input_tokens": 10}}}', "messages")[0]["written"], 170)


class Limits(unittest.TestCase):
    def setUp(self): self.t = tempfile.TemporaryDirectory(); self.top = pathlib.Path(self.t.name); self.gate = None
    def tearDown(self): self.gate and self.gate.close(); self.t.cleanup()
    def make(self, answers, purse=None, key=None, tries=2, **limits):
        self.provider = Provider(answers); self.gate = Gate(str(self.top / "g"), Upstream(self.provider.address, ["chat"], key, True, tries=tries), "real", PRICE, {**LIMITS, **limits}, {"chat": {"reasoning_effort": "low"}}, purse); return str(self.top / "g")
    OK = (200, json.dumps({"choices": [{"message": {"content": "hi"}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 10, "completion_tokens": 5}}).encode())
    def test_it_puts_right(self):
        g = self.make([self.OK], key="secret-1"); self.assertEqual(ask(g, max_tokens=99999, n=4, service_tier="priority", tools=[{"type": "web_search"}])[0], 200); _, body, head = self.provider.asked[0]
        self.assertEqual((body["model"], body["n"], body["reasoning_effort"]), ("real", 1, "low")); self.assertEqual(max(body.get("max_completion_tokens", 0), body.get("max_tokens", 0)), 100); self.assertNotIn("service_tier", body); self.assertNotIn("tools", body)
        self.assertEqual(head["Authorization"], "Bearer secret-1"); self.assertNotIn("secret-1", json.dumps(self.gate.rows) + json.dumps(self.gate.changed))
    def test_tools_that_come_in_the_conversation(self):
        # Codex does that for the models of its maker. One of them runs a program in which the others are functions.
        late = {"type": "additional_tools", "role": "developer", "tools": [{"type": "web_search"}, {"type": "namespace", "name": "functions", "tools": [{"type": "custom", "name": "exec", "description": "`await tools.exec_command(...)`"}]}]}
        body = {"model": "real", "input": [late, {"role": "user", "content": "hello"}]}; tools = pretend.tools_of(body); use = Use("send", {"to": "it's"})
        self.assertEqual(pretend.shell(tools)[:2], ("functions", "exec")); self.assertIn("tools.exec_command(", pretend.shell(tools)[2]("print(1)")); self.assertEqual(pretend.desk_call(tools, use, set())[:2], ("functions", "exec")); self.assertIn('mcp__desk__send"]({"to": "it\'s"})', pretend.desk_call(tools, use, set())[2])
        self.make([self.OK]); self.assertIsNone(self.gate.level("responses", body)); self.assertEqual(self.gate.changed, {"tools that run at the provider": 1}); self.assertEqual([t["type"] for t in body["input"][0]["tools"]], ["namespace"])
    def test_the_order_of_the_fields_is_no_merit(self):
        """The pretended model says how much was kept, by the order in which a provider reads: tools, instructions, conversation. Else whoever writes the conversation first looks dear."""
        got = []
        for order in (("model", "messages", "tools", "system"), ("system", "tools", "messages", "model")):
            p = pretend.Pretend(tasks.make("finish", 1), "right"); p.turn(); said = [{"role": "user", "content": "hello " * 400}]
            for n in (1, 2): body = {"model": "m", "messages": said * n, "system": "s" * 4000, "tools": [{"name": "bash", "description": "d" * 4000, "input_schema": {"type": "object", "properties": {"command": {"type": "string"}}}}]}; use = usage_of(b"".join(p.answer("/v1/messages", {k: body[k] for k in order})[2]), "messages")[0]
            p.closed.set(); got.append(use["cached"])
        self.assertGreater(min(got), 2000); self.assertLess(abs(got[0] - got[1]), 200)
    def test_who_can_be_told_the_price_of_long_requests_is_told(self):
        w = Wish({}, {}, "native", "m", "messages", "medium", 200000, 8192, {"in": .1, "cached": .01, "written": .125, "out": .5, "over": 100000, "more_in": 5, "more_out": 5}, False, self.top, self.top, "", None); ADAPTERS["pi"](w).setup()
        cost_ = json.loads((self.top / ".pi/agent/models.json").read_text())["providers"]["bench"]["models"][0]["cost"]; self.assertEqual(cost_["tiers"], [{"inputTokensAbove": 100000, "input": .5, "output": 2.5, "cacheRead": .05, "cacheWrite": .625}])
    def test_calls_end(self):
        g = self.make([self.OK]); self.assertEqual([ask(g)[0] for _ in range(7)], [200] * 5 + [400] * 2); self.assertEqual((len(self.provider.asked), self.gate.hit), (5, "calls"))
    def test_dollars_end(self):
        g = self.make([self.OK], dollars=1e-4, calls=99); [ask(g) for _ in range(5)]; self.assertEqual((len(self.provider.asked), self.gate.hit), (2, "dollars"))
    def test_errors_are_tried_again_here(self):
        g = self.make([(503, b"{}"), self.OK]); self.assertEqual(ask(g)[0], 200); self.assertFalse(down(self.gate.end(), 9)); self.assertEqual(self.gate.spent["calls"], 1)
    SPENT = {"type": "insufficient_quota", "code": "organization_spend_limit_exceeded", "message": "Your organization has reached its configured enforced spend limit."}
    def test_an_account_without_money_is_no_failure_of_the_harness(self):
        """A provider may say so with 429, or begin an answer with 200 and say it there. 26 runs counted as failed for that on 28 December 2026."""
        inside = sse({"type": "response.created", "response": {"id": "resp_1", "error": None, "usage": None}}, {"type": "error", "error": self.SPENT}, {"type": "response.failed", "response": {"error": self.SPENT, "usage": None}})
        for status, raw in ((429, json.dumps({"error": self.SPENT}).encode()), (200, inside), (400, json.dumps({"type": "error", "error": {"type": "invalid_request_error", "message": "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}).encode())):
            with self.subTest(status):
                (self.top / "p").unlink(missing_ok=True); purse = Purse(self.top / "p", 1.0); g = self.make([(status, raw)], purse, tries=4); ask(g); self.assertEqual((len(self.provider.asked), self.gate.hit, purse.spent()), (1, "account", 0)); self.assertIn("nothing with this key", self.gate.why)
                ask(g); self.assertEqual(len(self.provider.asked), 1, "nothing more is asked"); self.gate.close(); self.gate = None; (self.top / "g").unlink()
    def test_an_error_inside_an_answer(self):
        """Whose fault it was counts, not the 200 that it began with. What it cost nobody said."""
        for kind, fault in (("server_error", True), ("overloaded_error", True), ("rate_limit_exceeded", True), ("context_length_exceeded", False), ("invalid_request_error", False)):
            with self.subTest(kind):
                g = self.make([(200, sse({"type": "response.created", "response": {"error": None}}, {"type": "response.failed", "response": {"error": {"code": kind, "message": "no"}}})), self.OK]); ask(g); self.assertEqual(down(self.gate.end(), 9), fault); self.assertTrue(self.gate.rows[0]["unknown"]); self.assertIsNone(self.gate.hit)
                ask(g); self.assertFalse(down(self.gate.end(), 9), "it was answered in the end"); self.gate.close(); self.gate = None; (self.top / "g").unlink()
    def test_words_of_a_model_about_money_close_nothing(self):
        said = "Error: insufficient_quota, your credit balance is too low"
        self.make([(200, json.dumps({"choices": [{"message": {"content": said}}], "usage": {"prompt_tokens": 10, "completion_tokens": 5}}).encode())]); ask(str(self.top / "g")); self.assertIsNone(self.gate.hit); self.assertFalse(down(self.gate.end(), 9))
    def test_no_answer_counts_as_the_most(self):
        """It was sent, so it may have been paid for. It isn't sent again, and the purse isn't given the money back."""
        purse = Purse(self.top / "p", 1.0); g = self.make([None, self.OK], purse); self.assertEqual(ask(g)[0], 502); self.assertEqual(len(self.provider.asked), 1); self.assertTrue(self.gate.rows[0]["unknown"]); self.assertGreaterEqual(purse.spent(), 100 * 10 / 1e6); self.assertTrue(down(self.gate.end(), 9))
    def test_an_answer_that_breaks_off(self):
        g = self.make([(200, b'{"choices": [', 500)])
        try: ask(g)
        except http.client.HTTPException: pass
        for _ in range(100):
            if self.gate.rows[0]["dollars"] is not None: break
            threading.Event().wait(.02)
        self.assertTrue(self.gate.rows[0].get("unknown")); self.assertGreater(self.gate.rows[0]["dollars"], 100 * 10 / 1e6)
    def test_enough_is_set_aside_for_a_long_request(self):
        for over, short in ((10_000, True), (50, False)):
            with self.subTest(over): self.make([self.OK]); self.gate.price = {**PRICE, "over": over, "more_in": 5.0, "more_out": 5.0}; g = self.gate; ask(str(self.top / "g")); r = g.rows[0]; self.assertAlmostEqual(r["most"], MARGIN * ((r["bytes"] + EXTRA) * 2.0 + 100 * 10) / 1e6 * (1 if short else 5)); g.close(); self.gate = None; (self.top / "g").unlink()
    def test_the_purse_refuses_before_it_is_too_late(self):
        most = 7e-3; purse = Purse(self.top / "p", most); g = self.make([self.OK], purse, calls=99, dollars=9); [ask(g) for _ in range(60)]
        self.assertEqual(self.gate.hit, "purse"); self.assertLessEqual(purse.spent(), most); n = len(self.provider.asked); ask(g); self.assertEqual(len(self.provider.asked), n)


    def test_a_try_that_may_be_on_the_bill_sets_aside_its_own(self):
        """503 may come after the work. 429 never does. Each try that may have been paid for stays in the purse as the most it can have been."""
        for first, more in ((503, 1), (500, 1), (429, 0), (529, 0)):
            with self.subTest(first):
                purse = Purse(self.top / f"p{first}", 1.0); g = self.make([(first, b"{}"), self.OK], purse); self.assertEqual(ask(g)[0], 200); r = self.gate.rows[0]
                self.assertAlmostEqual(purse.spent(), r["dollars"] + more * r["most"]); self.assertAlmostEqual(r.get("lost", 0), more * r["most"]); self.assertAlmostEqual(r["dollars"], 60e-6); self.gate.close(); self.gate = None; (self.top / "g").unlink()
    def test_no_second_try_without_the_money_for_it(self):
        g = self.make([(503, b"{}"), self.OK]); most = Gate.most(self.gate, b"x" * 100, {"max_tokens": 100}); purse = self.gate.purse = Purse(self.top / "p", most * 1.5); self.assertEqual(ask(g)[0], 503)
        self.assertEqual(len(self.provider.asked), 1); self.assertTrue(self.gate.rows[0]["unknown"]); self.assertLessEqual(purse.spent(), purse.limit)
    def test_the_last_error_may_be_on_the_bill_too(self):
        for status, paid in ((500, True), (504, True), (429, False), (400, False)):
            with self.subTest(status): g = self.make([(status, b"{}")]); ask(g); r = self.gate.rows[0]; self.assertEqual(r["dollars"] == r["most"], paid); self.assertEqual(r["dollars"] == 0, not paid); self.gate.close(); self.gate = None; (self.top / "g").unlink()
    def test_what_costs_more_than_was_set_aside_shuts_the_purse(self):
        purse = Purse(self.top / "p", 99.0); g = self.make([(200, json.dumps({"usage": {"prompt_tokens": 9_000_000, "completion_tokens": 5}}).encode()), self.OK], purse, dollars=99, tokens=10**9)
        ask(g); self.assertEqual(ask(g)[0], 400); self.assertEqual(len(self.provider.asked), 1); self.assertEqual((self.gate.hit, purse.ceiling()), ("purse", 0)); self.assertAlmostEqual(purse.spent(), 9 + 5e-5, 3); self.assertRaises(Broke, purse.hold, "x", 0.01)
    def test_what_has_more_tokens_than_bytes_is_refused(self):
        far = [{"type": "image", "source": {"type": "url", "url": "https://x/y.png"}}, {"type": "image_url", "image_url": {"url": "https://x/y.png"}}, {"type": "input_image", "image_url": "https://x/y.png"}, {"type": "image", "source": {"type": "file", "file_id": "f"}},
               {"type": "document", "source": {"type": "base64", "data": "aa"}}, {"type": "input_file", "file_id": "f"}, {"type": "item_reference", "id": "i"}, {"type": "tool_result", "content": [{"type": "image", "source": {"type": "url", "url": "u"}}]}]
        g = self.make([self.OK])
        for x in far:
            with self.subTest(x): self.assertEqual(ask(g, messages=[{"role": "user", "content": [x]}])[0], 400)
        self.assertEqual(ask(g, thread={"id": "t"})[0], 400); self.assertEqual(self.provider.asked, [])
        for x in ({"type": "image", "source": {"type": "base64", "data": "aa"}}, {"type": "input_image", "image_url": "data:image/png;base64,aa"}, {"type": "tool_use", "name": "read", "input": {"file_id": "f", "type": "file"}}, {"type": "text", "text": "file_id"}):
            with self.subTest(x): self.assertIsNone(unbounded([{"role": "user", "content": [x]}]))
    def test_the_provider_does_not_sum_up(self):
        self.make([self.OK]); body = {"model": "real", "messages": [], "max_tokens": 5, "context_management": {"edits": [{"type": "compact_20260112"}]}}; self.assertIsNone(self.gate.level("messages", body)); self.assertNotIn("context_management", body)
        body = {"model": "real", "messages": [], "max_tokens": 5, "context_management": {"edits": [{"type": "clear_tool_uses_20250919"}]}}; self.gate.level("messages", body); self.assertIn("context_management", body)
        self.assertIsNone(usage_of(json.dumps({"usage": {"input_tokens": 3, "output_tokens": 1, "iterations": [{}, {}]}}).encode(), "messages")[0])
    SAID = {"id": "msg_1", "type": "message", "model": "real", "content": [], "stop_reason": "end_turn"}
    def anthropic(self, said, purse=None, key=None):
        self.provider = Provider([(200, json.dumps(said).encode())]); self.gate = Gate(str(self.top / "g"), Upstream(self.provider.address, ["messages"], key, True), "real", PRICE, {**LIMITS, "dollars": 99.0}, {}, purse); return str(self.top / "g")
    def fresh(self): self.gate.close(); self.gate = None; (self.top / "g").unlink()
    def test_work_in_one_country_costs_more(self):
        """A workspace can be set to it, so nothing in the request says it. It is a tenth more, and that tenth was set aside."""
        for geo, times in (("us", 1.1), ("global", 1), ("not_available", 1)):
            with self.subTest(geo): purse = Purse(self.top / f"p{geo}", 1.0); g = self.anthropic({**self.SAID, "usage": {"input_tokens": 100, "output_tokens": 7, "inference_geo": geo}}, purse); ask(g, "/v1/messages"); self.assertAlmostEqual(purse.spent(), times * (100 + 70) / 1e6); self.assertIsNone(self.gate.hit); self.fresh()
    def test_what_nobody_asked_for_shuts_the_purse(self):
        use = {"input_tokens": 100, "output_tokens": 7}
        for more in ({"model": "dearer"}, {"model": "real-6"}, {"usage": {**use, "speed": "fast"}}, {"usage": {**use, "service_tier": "priority"}}, {"usage": {**use, "iterations": [use, use]}}, {"usage": {**use, "server_tool_use": {"web_search_requests": 1}}}):
            with self.subTest(more): purse = Purse(self.top / "p", 1.0); g = self.anthropic({**self.SAID, "usage": use, **more}, purse); ask(g, "/v1/messages"); self.assertEqual(ask(g, "/v1/messages")[0], 400); self.assertEqual((len(self.provider.asked), purse.ceiling()), (1, 0)); self.assertAlmostEqual(purse.spent(), self.gate.rows[0]["most"]); self.fresh(); (self.top / "p").unlink()
        g = self.anthropic({**self.SAID, "model": "real-20261201", "usage": {**use, "service_tier": "standard", "speed": "standard", "server_tool_use": {"web_search_requests": 0}, "iterations": [use]}}, Purse(self.top / "p", 1.0)); ask(g, "/v1/messages"); self.assertIsNone(self.gate.hit)
    def test_only_known_fields_and_tools_go_out(self):
        mine = [{"name": "a", "input_schema": {}}, {"type": "custom", "name": "b", "input_schema": {}}, {"type": "bash_20250124", "name": "bash"}]
        g = self.anthropic({**self.SAID, "usage": {"input_tokens": 1, "output_tokens": 1}}); ask(g, "/v1/messages", max_tokens=-5, compaction={"type": "summarize"}, not_known_yet=1, speed="fast", fallbacks="default", inference_geo="us", service_tier="auto", metadata={"user_id": "u"}, context_management={"edits": [{"type": "something_new"}]},
            tools=[*mine, {"type": "tool_search_tool_bm25_20251119", "name": "t"}, {"type": "not_known_yet_1", "name": "s"}, {"type": "web_fetch_20260318", "name": "w"}])
        _, body, _ = self.provider.asked[0]; self.assertEqual(body.keys(), {"model", "messages", "max_tokens", "metadata", "tools"}); self.assertEqual(body["tools"], mine); self.assertEqual(body["max_tokens"], 0); self.assertIn("not_known_yet", self.gate.changed)
    def test_a_tool_that_is_named_is_written_out(self):
        tool = {"name": "big", "description": "x" * 5000, "input_schema": {}, "defer_loading": True}; said = [{"role": "user", "content": [{"type": "tool_result", "tool_use_id": "a", "content": [{"type": "tool_reference", "tool_name": "big"}] * 9}]}]
        self.anthropic({**self.SAID, "usage": {}}); body = {"messages": said, "tools": [tool], "max_tokens": 0}; raw = json.dumps(body).encode(); self.assertAlmostEqual(self.gate.most(raw, body), most(PRICE, raw + b"x" * 9 * len(json.dumps(tool)), 0))
    def test_a_key_that_cannot_be_sent_is_in_no_record(self):
        """The error about a wrong header has the header in it."""
        for key in ("secret-1\r", "secret-1\n", "secret-1 ", "secret\u20131"):
            with self.subTest(key):
                try: g = self.anthropic({**self.SAID, "usage": {}}, key=key); ask(g, "/v1/messages")
                except (ValueError, OSError) as e: self.assertNotIn("secret", str(e))
                self.assertNotIn("secret", json.dumps(self.gate.rows if self.gate else []))
                if self.gate: self.fresh()
    def test_a_purse_that_cannot_be_used_is_an_empty_one(self):
        """Else the harness would only see its line go dead, and lose."""
        for what in ("cut", "full"):
            with self.subTest(what):
                purse = Purse(self.top / what, 1.0)
                if what == "cut": purse.path.write_text('{"id": "a", "dol')
                else: purse.settle = purse.hold = mock.Mock(side_effect=OSError(28, "No space left on device"))
                g = self.make([self.OK], purse); self.assertEqual(ask(g)[0], 400); self.assertEqual((self.gate.hit, self.provider.asked), ("purse", [])); self.fresh()
        purse = Purse(self.top / "late", 1.0); purse.settle = mock.Mock(side_effect=OSError(28, "No space left on device")); g = self.make([self.OK], purse); ask(g); self.assertEqual(self.gate.hit, "purse"); self.assertAlmostEqual(purse.spent(), self.gate.rows[0]["most"])
    def test_an_account_that_is_shut_is_nobodys_failure(self):
        no = lambda kind, text="no": json.dumps({"type": "error", "error": {"type": kind, "message": text}}).encode()
        for status, raw, shut in ((401, b"{}", True), (402, b"{}", True), (403, no("permission_error"), True), (404, no("not_found_error"), True), (400, no("invalid_request_error", "Your credit balance is too low to access the Anthropic API"), True), (400, no("invalid_request_error"), False), (403, b"<html>", False), (413, no("request_too_large"), False)):
            with self.subTest((status, raw)): g = self.make([(status, raw)]); ask(g); self.assertEqual(self.gate.hit, "account" if shut else None); self.fresh()
        self.assertEqual(set(OUT), {"purse", "account"})


class Prices(unittest.TestCase):
    def test_nobody_counts_with_less_than_the_list(self):
        for name, k in KNOWN.items():
            p = {x: k[x] for x in ("in", "cached", "written", "out")}; long = {"over": k["over"], "more_in": k.get("more_in"), "more_out": k.get("more_out")} if k["over"] else {}
            with self.subTest(name):
                self.assertIsNone(too_cheap(name, {**p, **long}, True)); self.assertEqual(too_cheap(name, p, False) is not None, bool(k["over"])); self.assertIsNotNone(too_cheap(name, {**p, **long, "out": k["out"] * 0.9}, True))
                if long: self.assertIsNotNone(too_cheap(name, {**p, **long, "over": k["over"] + 1}, True)); self.assertIsNotNone(too_cheap(name, {**p, **long, "more_in": 2}, True))
    def test_a_model_that_nobody_looked_up(self): p = {"in": 1, "cached": 1, "written": 1, "out": 1}; self.assertIsNotNone(too_cheap("new", p, False)); self.assertIsNone(too_cheap("new", p, True))


class Purses(unittest.TestCase):
    def setUp(self): self.t = tempfile.TemporaryDirectory(); self.p = pathlib.Path(self.t.name) / "purse"
    def tearDown(self): self.t.cleanup()
    def test_many_at_once_never_go_over(self):
        ps = [subprocess.Popen([sys.executable, "-B", "-c", SPEND, str(pathlib.Path(__file__).resolve().parent.parent), str(self.p)]) for _ in range(5)]
        self.assertEqual(sum(p.wait() for p in ps), 100); self.assertAlmostEqual(Purse(self.p, 1.0).spent(), 1.0)
    def test_a_crash_between_counts_as_spent(self):
        Purse(self.p, 1.0).hold("a", 0.7); again = Purse(self.p, 1.0); self.assertAlmostEqual(again.spent(), 0.7); self.assertRaises(Broke, again.hold, "b", 0.4); again.settle("a", 0.1); again.hold("b", 0.4)
    def test_the_ceiling_in_the_file_holds_whatever_is_typed(self):
        p = Purse(self.p, 1000.0); self.assertEqual(p.ceiling(), float("inf")); p.cap(1.0); p.hold("a", 0.9); self.assertRaises(Broke, Purse(self.p, 1000.0).hold, "b", 0.2); p.cap(50); self.assertEqual(p.ceiling(), 1.0); self.assertRaises(Broke, p.hold, "b", 0.2); self.assertAlmostEqual(p.spent(), 0.9)
    def test_nobody_gets_money_back(self):
        p = Purse(self.p, 1.0); p.hold("a", 0.7); p.settle("a", -5.0); p.settle("a", float("nan")); self.assertAlmostEqual(p.spent(), 0.7); self.assertRaises(Broke, p.hold, "b", 0.4)
        for bad in ("-5.0", "NaN"):
            with self.subTest(bad):
                self.p.write_text('{"id": "a", "dollars": ' + bad + '}\n')
                with self.assertRaises(Exception): p.hold("c", 0.1)
    def test_half_a_line_is_not_forgotten(self):
        Purse(self.p, 1.0).hold("a", 0.7)
        with open(self.p, "a") as f: f.write('{"hold": "b", "dol')
        with self.assertRaises(Exception): Purse(self.p, 1.0).hold("c", 0.1)


if __name__ == "__main__": unittest.main()
