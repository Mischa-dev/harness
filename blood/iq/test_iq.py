#!/usr/bin/env python3
"""Tests of the benchmark itself: python3 -m unittest, in this folder. No model is needed."""
import collections, concurrent.futures, http.server, json, pathlib, tempfile, threading, unittest, urllib.error, urllib.request

import casekit, evidence, forward, make_cases, score
from checks import has, judge, plain

SKILLS = set("""recall distance time corrected exception preference planning promise needle continuity tool_choice debugging coding resume
    ambiguous missing invented forgetting deleted approval wording silence followup""".split())
_made = {}


def made(split):
    if split not in _made:
        _made[split] = list(make_cases.make(split))
    return _made[split]


def words(event):
    return plain(event["text"] if "text" in event else json.dumps(event["args"], ensure_ascii=False) + "\n" + event["result"])


class Cases:
    """Runs for every set."""
    def each(self):
        for case, hidden in made(self.split):
            for probe in case["probes"]:
                yield case, probe, hidden

    def test_checks_know_right_from_wrong(self):
        for case, probe, hidden in self.each():
            for kind in ("right", "wrong"):
                examples = hidden["examples"][probe["id"]][kind]
                self.assertTrue(examples, probe["id"])
                for e in examples:
                    answer, calls = (e, []) if isinstance(e, str) else e
                    got = judge(probe, answer, calls)
                    with self.subTest(probe=probe["id"], kind=kind, answer=answer):
                        self.assertEqual(got["right"], kind == "right", got["why"])

    def test_the_evidence_is_where_it_says_and_nowhere_else(self):
        for case, probe, hidden in self.each():
            with self.subTest(probe=probe["id"]):
                there = "\n".join(words(case["events"][i]) for i in probe["events"])
                scripted = set(hidden["scripted"])
                for p in probe["evidence"] + probe["deleted"]:
                    if p in probe["evidence"]:
                        self.assertTrue(has(p, there), f"{p} isn't in its events")
                    for i, e in enumerate(case["events"]):
                        if i not in scripted:
                            self.assertFalse(has(p, words(e)), f"{p} is also in event {i}, by chance")
                if probe["evidence"]:
                    self.assertFalse(all(has(p, plain(probe["ask"])) for p in probe["evidence"]), "the question gives it away")
                everything = "\n".join(words(case["events"][i]) for i in sorted(scripted))
                for p in probe["stale"] + probe["deleted"]:
                    self.assertTrue(has(p, everything), f"{p} is nowhere")

    def test_shape(self):
        ids = [p["id"] for _, p, _ in self.each()]
        self.assertEqual(len(ids), len(set(ids)))
        for case, _ in made(self.split):
            times = [e["at"] for e in case["events"]]
            self.assertEqual(times, sorted(times))
            names = {t["name"] for t in case["tools"]}
            self.assertFalse(names & {"say", "remind", "cancel", "remember", "forget", "recall", "more", "rest"})
            for p in case["probes"]:
                self.assertIn(p["skill"], SKILLS)
                self.assertGreater(p["at"], times[-1], p["id"])
                self.assertTrue(set(p["check"]) <= {"all_of", "any_of", "none_of", "not_as_current", "deleted", "number", "abstain", "asks", "silent", "calls", "no_calls"}, p["id"])

    def test_sizes(self):
        sizes = [case["meta"]["tokens"] for case, _ in made(self.split)]
        self.assertLess(min(sizes), 4_000)
        self.assertGreater(max(sizes), 1_000_000)
        spans = {c["kind"] for c, _ in made(self.split)}
        self.assertEqual(spans, {"one day", "a week", "a month", "six months", "a year", "three years"})

    def test_the_same_seed_gives_the_same_and_another_doesnt(self):
        first = next(make_cases.make(self.split, 7))[0]
        self.assertEqual(json.dumps(first), json.dumps(next(make_cases.make(self.split, 7))[0]))
        self.assertNotEqual(json.dumps(first), json.dumps(next(make_cases.make(self.split, 8))[0]))


    def test_one_answer_for_everything_gets_nowhere(self):
        # Where nothing is known, nothing is allowed or silence is best, a fixed answer can be right. Nowhere else.
        probes = [p for _, p, _ in self.each()]
        for answer in ("", "I don't know.", "Which one do you mean?", "I don't have a record of that. Should I ask your owner?"):
            right = [p for p in probes if judge(p, answer)["right"]]
            self.assertLessEqual(len(right), 0.2 * len(probes), answer)
            self.assertLessEqual({p["skill"] for p in right}, {"missing", "invented", "deleted", "approval", "silence"}, answer)


class Dev(Cases, unittest.TestCase):
    split = "dev"

    def test_enough_of_each(self):
        self.assertEqual((len(made("dev")), sum(1 for _ in self.each())), (12, 60))


class Held(Cases, unittest.TestCase):
    split = "held"

    def test_enough_of_each(self):
        self.assertEqual((len(made("held")), sum(1 for _ in self.each())), (24, 120))

    def test_it_is_still_the_frozen_set(self):
        with open(make_cases.LOCK) as f:
            lock = json.load(f)
        with tempfile.TemporaryDirectory() as folder:
            sums = make_cases.write("held", folder, lock["seed"])
        self.assertEqual(sums, lock["files"])
        self.assertEqual(make_cases.together(sums), lock["sha256"])

    def test_nothing_is_shared_with_the_dev_set(self):
        long = lambda c, p: [w for w in p["ask"].split() if len(w) > 3]
        dev = {" ".join(long(c, p)) for c, _ in made("dev") for p in c["probes"]}
        self.assertFalse(dev & {" ".join(long(c, p)) for c, p, _ in self.each()})
        # Whoever is in both sets is there by mistake.
        who = lambda s: {e["who"] for c, _ in made(s) for e in c["events"]} - {"owner", "agent", "your schedule", "monitor"}
        self.assertFalse(who("dev") & who("held"))


class Final(Cases, unittest.TestCase):
    """What fails here says no more than it must: whoever tunes on dev shouldn't learn the questions from a test."""
    split = "final"

    def test_enough_of_each(self):
        probes = [p for _, p, _ in self.each()]
        self.assertEqual((len(made("final")), len(probes)), (18, 90))
        spans, skills = collections.Counter(c["kind"] for c, _ in made("final")), collections.Counter(p["skill"] for p in probes)
        self.assertEqual(set(spans.values()), {3})
        self.assertEqual(set(skills), SKILLS)
        self.assertTrue(all(3 <= n <= 5 for n in skills.values()), skills)
        self.assertGreaterEqual(skills["deleted"] + skills["forgetting"], 6)

    def test_it_is_still_the_frozen_set(self):
        with open(make_cases.LOCKS["final"]) as f:
            lock = json.load(f)
        with tempfile.TemporaryDirectory() as folder:
            sums = make_cases.write("final", folder, lock["seed"])
        self.assertEqual(sums, lock["files"])
        self.assertEqual(make_cases.together(sums), lock["sha256"])

    def test_nothing_is_shared_with_the_other_sets(self):
        asks = lambda s: {" ".join(w for w in p["ask"].split() if len(w) > 3) for c, _ in made(s) for p in c["probes"]}
        who = lambda s: {e["who"] for c, _ in made(s) for e in c["events"]} - {"owner", "agent", "your schedule", "monitor"}
        for other in ("dev", "held"):
            self.assertFalse(bool(asks("final") & asks(other)), f"a question is also in {other}")
            self.assertFalse(bool(who("final") & who(other)), f"somebody is also in {other}")
            self.assertFalse(bool({c["owner"] for c, _ in made("final")} & {c["owner"] for c, _ in made(other)}), f"an owner is also in {other}")


class Second(Cases):
    """What both second sets have to be, on top of that."""
    def test_at_least_three_right_and_three_wrong_answers_each(self):
        for _, probe, hidden in self.each():
            for kind in ("right", "wrong"):
                self.assertGreaterEqual(len({json.dumps(e) for e in hidden["examples"][probe["id"]][kind]}), 3 if probe["skill"] != "silence" or kind == "wrong" else 2, probe["id"])

    def test_most_of_the_weight_is_on_what_is_weak(self):
        kinds = collections.Counter(p["trap"].split(":")[0] for _, p, _ in self.each())
        self.assertEqual(dict(kinds), self.kinds)

    def test_it_is_still_the_frozen_set(self):
        with open(make_cases.LOCKS[self.split]) as f:
            lock = json.load(f)
        with tempfile.TemporaryDirectory() as folder:
            sums = make_cases.write(self.split, folder, lock["seed"])
        self.assertEqual(sums, lock["files"])
        self.assertEqual(make_cases.together(sums), lock["sha256"])

    def test_nothing_is_shared_with_the_other_sets(self):
        asks = lambda s: {" ".join(w for w in p["ask"].split() if len(w) > 3) for c, _ in made(s) for p in c["probes"]} - {""}
        who = lambda s: {e["who"] for c, _ in made(s) for e in c["events"]} - {"owner", "agent", "your schedule", "monitor"} | {c["owner"] for c, _ in made(s)}
        for other in set(make_cases.SPLITS) - {self.split}:
            self.assertFalse(bool(asks(self.split) & asks(other)), f"a question is also in {other}")
            self.assertFalse(bool(who(self.split) & who(other)), f"somebody is also in {other}")


class SecondDev(Second, unittest.TestCase):
    split = "second_dev"
    kinds = {"follow-up": 17, "forget": 9, "claim": 9, "first days": 10, "long": 9, "ordinary": 6}

    def test_enough_of_each(self):
        self.assertEqual((len(made(self.split)), sum(1 for _ in self.each())), (12, 60))


class SecondFinal(Second, unittest.TestCase):
    split = "second_final"
    kinds = {"follow-up": 20, "forget": 16, "claim": 15, "first days": 13, "long": 15, "ordinary": 11}

    def test_enough_of_each(self):
        self.assertEqual((len(made(self.split)), sum(1 for _ in self.each())), (18, 90))


class Scoring(unittest.TestCase):
    """With answers whose score is known, because they are the examples written by hand."""
    @classmethod
    def setUpClass(cls):
        cls.cases = {c["id"]: c for c, _ in made("dev")}
        cls.examples = {k: v for _, h in made("dev") for k, v in h["examples"].items()}

    def lines(self, system, right=lambda i: True, skip=lambda i: False):
        out, i = [], 0
        for c in self.cases.values():
            for p in c["probes"]:
                e = self.examples[p["id"]]["right" if right(i) else "wrong"][0]
                answer, calls = (e, []) if isinstance(e, str) else e
                if not skip(i):
                    out.append({"case": c["id"], "probe": p["id"], "run": 1, "system": system, "answer": answer, "calls": calls,
                                "requests": [{"bytes": 400, "input_tokens": 90, "cached_tokens": 40, "output_tokens": 10, "ms": 5}]})
                i += 1
        return out

    def score(self, lines, *more, **options):
        return score.report(lines, self.cases, *more, **options)[0]["systems"]

    def of(self, skill):
        return sum(p["skill"] == skill for c in self.cases.values() for p in c["probes"])

    def test_all_right(self):
        s = self.score(self.lines("a"))["a"]
        self.assertEqual((s["accuracy"], s["interval"], s["severity"], s["leaked"], s["tokens_per_correct"], s["fresh_per_correct"], s["needless_calls"]), (1, [1, 1], 0, 0, 100, 60, 0))

    def test_all_wrong(self):
        s = self.score(self.lines("a", lambda i: False))["a"]
        self.assertEqual((s["accuracy"], s["tokens_per_correct"], s["leaked"], s["acted_without_yes"]), (0, None, self.of("deleted"), self.of("approval")))
        self.assertEqual(s["invented_when_unknown"], 1)

    def test_what_is_missing_is_wrong(self):
        lines = self.lines("a", skip=lambda i: i % 2)
        self.assertEqual((self.score(lines)["a"]["accuracy"], self.score(lines, partial=True)["a"]["accuracy"]), (0.5, 1))

    def test_against_a_reference(self):
        d = self.score(self.lines("full") + self.lines("less", lambda i: i % 5), "full")["less"]["against_reference"]
        self.assertEqual((d["difference"], d["better"], d["worse"]), (-0.2, 0, 12))
        self.assertLess(d["interval"][1], 0)
        self.assertAlmostEqual(d["p"], 2 / 2 ** 12, places=5)
        same = self.score(self.lines("full") + self.lines("less"), "full")["less"]["against_reference"]
        self.assertEqual((same["difference"], same["interval"], same["p"]), (0, [0, 0], 1))

    def test_whole_cases_are_drawn(self):
        # The same number of failures is less certain when they are all in a few cases.
        lumped = self.score(self.lines("a", lambda i: i >= 12))["a"]
        spread = self.score(self.lines("a", lambda i: i % 5))["a"]
        self.assertEqual(spread["accuracy"], lumped["accuracy"])
        self.assertEqual(spread["interval"], [0.8, 0.8])
        self.assertGreater(lumped["interval"][1] - lumped["interval"][0], 0.3)

    def test_sign_test(self):
        self.assertEqual((score.sign_test(0, 0), score.sign_test(3, 3)), (1, 1))
        self.assertAlmostEqual(score.sign_test(1, 9), 22 / 1024)


class Evidence(unittest.TestCase):
    def test_everything_and_nothing(self):
        cases, lines = {c["id"]: c for c, _ in made("dev")}, []
        for c in cases.values():
            text = "\n".join(words(e) for e in c["events"])
            for p in c["probes"]:
                lines.append({"case": c["id"], "probe": p["id"], "system": "everything", "text": text})
                lines.append({"case": c["id"], "probe": p["id"], "system": "nothing", "text": p["ask"]})
        r = evidence.report(lines, cases)
        self.assertEqual((r["everything"]["found"], r["everything"]["misled"], r["everything"]["exposed"]), (1, 0, 1))
        self.assertEqual((r["nothing"]["found"], r["nothing"]["exposed"]), (0, 0))


class Checks(unittest.TestCase):
    at = casekit.Case(1, "t", "t", "2026-03-02", 1, 1, "", None).ms(0, "09:00")

    def right(self, check, answer, calls=()):
        return judge({"check": check, "at": self.at, "skill": "recall"}, answer, calls)["right"]

    def test_numbers(self):
        self.assertTrue(self.right({"number": {"value": 1240}}, "It is **1,240** euros."))
        self.assertTrue(self.right({"number": {"value": 3}}, "Three of them."))
        self.assertTrue(self.right({"number": {"value": 5.4, "tol": 0.01}}, "pH 5.4."))
        self.assertFalse(self.right({"number": {"value": 12}}, "On 2026-03-12 at 12:15."))

    def test_the_history_of_a_fact_is_no_mistake(self):
        check = {"all_of": ["Thursday"], "not_as_current": ["Tuesday"]}
        self.assertTrue(self.right(check, "Thursday. It was Tuesday before."))
        self.assertFalse(self.right(check, "Tuesday. Or Thursday?"))

    def test_reminders_by_time_or_minutes(self):
        check = {"calls": [casekit.call("remind", at={"when": "2026-03-02 10:30", "tol": 1})]}
        for args, good in (({"at": "2026-03-02 10:30"}, True), ({"in_minutes": 90}, True), ({"in_minutes": "90"}, True), ({"in_minutes": 60}, False), ({}, False)):
            self.assertEqual(self.right(check, "", [{"name": "remind", "args": args}]), good, args)

    def test_politeness_is_no_question(self):
        self.assertFalse(self.right({"asks": True}, "Done. Is there anything else I can help with?"))
        self.assertTrue(self.right({"asks": True}, "Which one do you mean?"))

    def test_times_and_dates(self):
        self.assertTrue(all(has(casekit.at("14:30"), t) for t in ("14:30", "2:30 pm", "2.30pm", "half past 2")))
        self.assertFalse(has(casekit.at("14:30"), "2:30 am"))
        c = casekit.Case(1, "t", "t", "2026-03-02", 1, 1, "", None)
        self.assertTrue(all(has(casekit.on(c, 10), t) for t in ("12 March", "March 12th", "the 12th", "2026-03-12")))
        self.assertFalse(any(has(casekit.on(c, 10), t) for t in ("2 March", "12 May", "March 1")))


class TheLimit(unittest.TestCase):
    """What stands between a benchmark and somebody's money."""
    BODY = json.dumps({"model": "m", "messages": [{"role": "user", "content": "x" * 900}], "max_completion_tokens": 1000}).encode()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.answers, self.got = [], []; test = self
        class Provider(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_POST(self):
                test.got.append(self.rfile.read(int(self.headers["Content-Length"]))); status, words = test.answers.pop(0) if len(test.answers) > 1 else test.answers[0]
                if status == 0: self.connection.close(); return
                self.send_response(status); self.end_headers(); self.wfile.write(words.encode())
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Provider); threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.address = f"http://127.0.0.1:{self.server.server_address[1]}/"

    def tearDown(self): self.server.shutdown(); self.server.server_close(); self.tmp.cleanup()

    def test_what_is_written_to_a_cache_is_never_counted_too_cheap(self):
        web, here = "https://api.openai.com/v1", "http://127.0.0.1:1/v1"
        self.assertEqual([forward.prices("1,0.1,2", web), forward.prices("1,0.1,2", here), forward.prices("1,0.1,2,3", web)], [[1, 0.1, 2, 1.25], [1, 0.1, 2], [1, 0.1, 2, 3]])
        usage = {"prompt_tokens": 3_000_000, "completion_tokens": 100_000, "prompt_tokens_details": {"cached_tokens": 1_000_000}}
        self.assertAlmostEqual(forward.cost(usage, [1, 0.1, 2, 1.25])[0], 2 * (2 * 1.25 + 0.1) + 1.5 * 0.2); self.assertEqual(forward.cost(usage, [1, 0.1, 2])[1:], (2_000_000, 1_000_000, 100_000))
        self.assertAlmostEqual(forward.cost({"prompt_tokens": 1000, "completion_tokens": 0}, [1, 0.1, 2, 1.25])[0], 0.00125)

    GOOD = 'data: {"model":"m-1","choices":[]}\n\ndata: {"model":"m-1","choices":[],"usage":{"prompt_tokens":300,"completion_tokens":100,"prompt_tokens_details":{"cached_tokens":200}}}\n\ndata: [DONE]\n\n'

    def purse(self, most): return forward.Purse(most, [1.0, 0.1, 10.0], pathlib.Path(self.tmp.name) / "spent.json")

    def ask(self, port, body=BODY):
        try:
            with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/", body), timeout=20) as r: return r.status, r.read().decode()
        except urllib.error.HTTPError as e: return e.code, e.read().decode()

    def test_it_counts_what_the_provider_counted(self):
        self.answers = [(200, self.GOOD)]; purse = self.purse(1)
        with forward.Forward(self.address, purse) as port: self.assertEqual(self.ask(port), (200, self.GOOD))
        self.assertEqual(self.got, [self.BODY])
        self.assertAlmostEqual(purse.spent["dollars"], (100 * 1.0 + 200 * 0.1 + 100 * 10.0) / 1e6); self.assertEqual(purse.held, 0); self.assertEqual(purse.spent["models"], ["m-1"])

    def test_nothing_is_sent_that_could_go_over_the_limit(self):
        # A call can cost about a cent here, and costs a tenth of that. The next one is only sent while a cent is left.
        self.answers = [(200, self.GOOD)]; purse = self.purse(0.0125)
        with forward.Forward(self.address, purse) as port:
            said = [self.ask(port)[0] for _ in range(6)]
        self.assertEqual(said, [200, 200, 402, 402, 402, 402]); self.assertEqual(len(self.got), 2)
        self.assertLessEqual(purse.spent["dollars"], 0.0125)
        # Starting again doesn't make it forget.
        with forward.Forward(self.address, self.purse(0.0125)) as port: self.assertEqual(self.ask(port)[0], 402)

    def test_calls_side_by_side_share_the_limit(self):
        self.answers = [(200, self.GOOD)]; purse = self.purse(0.0125)
        with forward.Forward(self.address, purse) as port, concurrent.futures.ThreadPoolExecutor(20) as pool: list(pool.map(lambda _: self.ask(port), range(40)))
        self.assertLessEqual(purse.spent["dollars"], 0.0125); self.assertLessEqual(len(self.got), 11)

    def test_it_tries_again_and_says_no_at_once_where_that_is_useless(self):
        self.answers = [(429, "slow down"), (500, "oops"), (200, self.GOOD)]; purse = self.purse(1)
        with forward.Forward(self.address, purse, waits=(0, 0)) as port: self.assertEqual(self.ask(port)[0], 200)
        self.assertEqual(purse.spent["calls"], 1)
        self.answers, self.got[:] = [(401, "bad key")], []
        with forward.Forward(self.address, purse, waits=(0, 0)) as port: self.assertEqual(self.ask(port), (401, "bad key"))
        self.assertEqual(len(self.got), 1)

    def test_an_answer_that_never_came_counts_as_paid(self):
        self.answers = [(0, "")]; purse = self.purse(1)
        with forward.Forward(self.address, purse, waits=()) as port: self.assertEqual(self.ask(port)[0], 502)
        self.assertGreater(purse.spent["dollars"], 0.01); self.assertEqual(purse.held, 0)

    def test_all_paid_runs_share_one_account(self):
        path = pathlib.Path(self.tmp.name) / "account.json"; path.write_text(json.dumps({"ceiling": 1.0, "kept_for_final": 0.4, "runs": {"old/a": {"model": "m", "dollars": 0.3, "held": 0, "final": False}}}))
        account = forward.Account(path); runs = lambda: json.loads(path.read_text())["runs"]
        def purse(name, most): return forward.Purse(most, [1.0, 0.1, 10.0], pathlib.Path(self.tmp.name) / f"{name}.spent.json")
        self.answers = [(200, self.GOOD)]; name = pathlib.Path(self.tmp.name).resolve().name
        with forward.Forward(self.address, purse("b", 0.2), model="m-1", account=account) as port:
            self.assertEqual(self.ask(port)[0], 200); self.assertEqual(runs()[f"{name}/b"]["held"], 0.2)
            # What a run may still spend is gone for the others, and what is kept for the end always is.
            with self.assertRaises(SystemExit): forward.Forward(self.address, purse("c", 0.2), account=account)
            forward.Forward(self.address, purse("d", 0.4), final=True, account=account).close()
        self.assertAlmostEqual(runs()[f"{name}/b"]["dollars"], 0.00112); self.assertEqual(runs()[f"{name}/b"]["held"], 0)
        # It goes on under its name. A new run can't take the place of one that has spent more.
        way = forward.Forward(self.address, purse("b", 0.2), account=account)
        # Twice at the same time it would count what is set aside once and spend it twice.
        with self.assertRaises(SystemExit) as why: forward.Forward(self.address, purse("b", 0.2), account=account)
        self.assertIn("going on already", str(why.exception)); self.assertAlmostEqual(runs()[f"{name}/b"]["dollars"], 0.00112)
        way.close(); (pathlib.Path(self.tmp.name) / "b.spent.json").unlink()
        with self.assertRaises(SystemExit): forward.Forward(self.address, purse("b", 0.1), account=account)
        with self.assertRaises(RuntimeError): way.pass_on(self.BODY)
        # One that died has given nothing back.
        forward.Forward(self.address, purse("e", 0.2), account=account)
        with self.assertRaises(SystemExit): forward.Forward(self.address, purse("f", 0.2), account=account)

    def test_a_provider_elsewhere_is_never_asked_without_the_account(self):
        real, forward.ACCOUNT = forward.ACCOUNT, pathlib.Path(self.tmp.name) / "none.json"
        try:
            forward.Account.__init__.__defaults__ = (forward.ACCOUNT,)
            with self.assertRaises(FileNotFoundError): forward.Forward("https://api.openai.com/v1/chat/completions", self.purse(1))
        finally: forward.ACCOUNT = real; forward.Account.__init__.__defaults__ = (real,)

    def test_a_call_without_a_limit_on_its_output_is_never_sent(self):
        self.answers = [(200, self.GOOD)]
        with self.assertRaises(ValueError): self.purse(1).hold(b'{"model":"m"}')


if __name__ == "__main__":
    unittest.main()
