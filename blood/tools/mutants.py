#!/usr/bin/env python3
"""Breaks the core on purpose, one line at a time, and checks that its tests notice.

Works on copies in a temporary folder. Usage: tools/mutants.py [WORDS]
With WORDS, only the breakages whose description has them.
"""
import concurrent.futures, pathlib, shutil, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent.parent
# (what breaks, file, old, new). `old` must appear exactly once.
MUTANTS = [
    ("a started call is forgotten after a crash", "next.blood",
     "for c in s.calls { if c.phase is .Started { out", "for c in s.calls { if c.phase is .Allowed { .. } { out"),
    ("a second request is forgotten", "apply.blood", "if !a.read || a.reply_to != \"\" && a.reply_to != to {", "if !a.read {"),
    ("the owner breaking in loses a request", "apply.blood", "if turn.owed is .Some(a) { s.inbox.push(a.again()) }\n        turn.owed", "turn.owed"),
    ("anything else that was interrupted runs again", "next.blood", "if c.name == SAY {", "if true {"),
    ("work for others stops an answer", "next.blood", "a.urgent && s.joins(a)", "a.urgent"),
    ("a started message is forgotten after a crash", "next.blood",
     "for c in s.aside { if c.phase is .Started { out", "for c in s.aside { if c.phase is .Done { .. } { out"),
    ("a held call is lost", "apply.blood", "            s.aside.push(held)\n", ""),
    ("stopping doesn't stop", "apply.blood", "            s.collect()\n            s.turn = .None\n", ""),
    ("stopping loses track of an approved call", "apply.blood",
     "if c.phase is .Started { c.phase = .Done { text: UNKNOWN, failed: true } }", "let _ = c"),
    ("a no counts as a yes", "apply.blood", "c.phase = if yes {", "c.phase = if yes || true {"),
    ("a yes never lapses", "next.blood",
     "                if now >= until { return .Record(lapsed(c.n)) }\n                return", "                return"),
    ("held calls run without a yes", "next.blood",
     "            .Held { until } => if now >= until { return .Record(lapsed(c.n)) }",
     "            .Held { until } => { return .Run { call: c.clone(), allowed: true } }"),
    ("outside words skip the reader", "apply.blood", "read: trust != .Outside", "read: true"),
    ("unread outside words are shown", "apply.blood",
     "if !a.read || a.reply_to", "if a.reply_to"),
    ("a repeated message counts twice", "apply.blood", "if s.heard.any({ k => k.hash == hash && k.text == key }) { return }", ""),
    ("a pause is ignored", "next.blood", "if s.paused is .Some(why) {", "if s.paused is .Some(why) && false {"),
    ("any pause ends by itself", "next.blood", "if why != TOO_MANY_MESSAGES { return .Rest { until: .None } }", ""),
    ("a spent budget never comes back", "next.blood", "if day_of(now, rules) != s.budget.day { return .Record(.Resumed) }", ""),
    ("the night isn't quiet", "next.blood", "if !too_many && (urgent || !quiet)", "if !too_many"),
    ("unasked messages have no limit", "next.blood", "let too_many = used >=", "let too_many = false && used >="),
    ("yesterday's messages count today", "apply.blood", "    b.unasked = 0\n", ""),
    ("a second answer is asked for during a call", "next.blood",
     "if s.calls.len() > 0 { return .Rest { until: if unread is .Some(_) { .Some(s.retry_at) } else { .None } } }", ""),
    ("the model can be asked in the middle of its calls", "apply.blood", "if s.asking || s.calls.len() > 0 { return }\n    let local", "if s.asking { return }\n    let local"),
    ("spending is not counted", "apply.blood", "b.spent = b.spent.saturating_add(cost)", ""),
    ("readers aren't counted", "apply.blood", "s.budget.spent = changed(s.budget.spent, cost)", ""),
    ("readers run without money", "next.blood", "if broke(s, rules, now) is .Some(why) { return .Record(.Paused { why }) }\n        return step", "return step"),
    ("a crash hides what a call cost", "apply.blood",
     "s.budget.spend(if why is .Busy | .Rejected { 0 } else { s.budget.reserved })", "s.budget.spend(0)"),
    ("the budget is checked too late", "next.blood", "if spent.saturating_add(rules.reserve) >", "if spent >"),
    ("stopping leaves a call without a result", "apply.blood",
     "                if !(c.phase is .Done { .. }) { c.phase = .Done { text, failed: true } }", "                let _ = text"),
    ("a worker's budget isn't set aside", "apply.blood", "s.budget.spent = s.budget.spent.saturating_add(worker.limit)", ""),
    ("a worker gets money that a model call needs", "next.blood", "spent.saturating_add(s.budget.reserved)", "spent"),
    ("a worker's result counts again", "apply.blood", "let .Some(w) = s.let_go(worker) else { return }",
     "let w = s.let_go(worker) ?? Worker { n: worker, task: \"\", changes: [], limit: 20, day: s.budget.day }"),
    ("results arrive one at a time", "apply.blood",
     "s.calls.len() > 0 && s.calls.all({ c => c.phase is .Done { .. } })", "s.calls.any({ c => c.phase is .Done { .. } })"),
    ("a handoff loses who waits", "apply.blood", "if turn.owed is .Some(a) { s.inbox.push(a.again()) } else if turn.unfinished {", "if turn.unfinished {"),
    ("a handoff loses unfinished work", "apply.blood", "else if turn.unfinished {", "else if false {"),
    ("a handoff loses what arrives during it", "apply.blood", "if s.turn is .Some(t) && t.closing { s.edit_turn { mut t => t.steps += 1 }; return }", ""),
    ("a long outage ends the turn", "apply.blood", "if why is .Busy | .Interrupted { s.edit_turn", "if false { s.edit_turn"),
    ("a turn in circles ends in silence", "apply.blood", "            if t.reply_to != \"\" {\n                s.send(", "            if false {\n                s.send("),
    ("a flood silences the agent for its owner", "next.blood", "if !turn_open && !s.owner_waits() && too_often", "if !turn_open && too_often"),
    ("a flood of messages silences it for its owner", "next.blood", "if s.owner_waits() || now >= quiet {", "if now >= quiet {"),
    ("nothing slows down an agent that wakes itself", "next.blood", "if free > now {", "if false {"),
    ("the owner's own turns count as a loop", "apply.blood", "if !s.owner_waits() { s.budget.turns.push(s.at) }", "s.budget.turns.push(s.at)"),
    ("strangers go before the owner", "next.blood", "    if s.owner_waits() { return .None }\n", ""),
    ("the reader is asked again and again in an outage", "next.blood", "if unread is .Some(step) && now >= s.retry_at {", "if unread is .Some(step) {"),
    ("words to the agent can be held back as talk", "next.blood", "&& a.reply_to == \"\" && a.trust != .Owner }", "&& a.trust != .Owner }"),
    ("talk not worth waking for wakes the agent", "next.blood", "let news = s.inbox.any({ a => a.worth != .No && now", "let news = s.inbox.any({ a => now"),
    ("a late result forgets who asked for it", "apply.blood", "phase: .Held { until }, reply_to: s.answers_to(), ..", "phase: .Held { until }, .."),
    ("a worker's report forgets who asked for it", "apply.blood", "day: s.budget.day, reply_to: s.answers_to(), ..", "day: s.budget.day, .."),
]


def run(mutant):
    what, name, old, new = mutant
    with tempfile.TemporaryDirectory() as tmp:
        root = pathlib.Path(tmp) / "blood"
        # Everything, because the lock file has to match the packages.
        shutil.copytree(HERE, root, ignore=shutil.ignore_patterns(".blood", "bin"))
        path = root / "core" / name
        text = path.read_text()
        if text.count(old) != 1:
            return what, f"can't apply: {text.count(old)} matches"
        path.write_text(text.replace(old, new))
        done = subprocess.run(["blood", "test", "core", "--release"], cwd=root, capture_output=True, text=True, timeout=300)
        out = done.stdout + done.stderr
        if "refused=0" not in out:
            return what, "doesn't compile: " + out[-600:]
        if done.returncode == 0:
            return what, "NOT CAUGHT"
        why = [line for line in out.splitlines() if "custom:" in line]
        return what, "caught: " + (why[0].split("custom:")[1][:150] if why else "by another test")


clean = run(("nothing", "next.blood", "pub fn next(", "pub fn next("))
if clean[1] != "NOT CAUGHT":
    sys.exit(f"The tests must pass before anything is broken. {clean[1]}")
with concurrent.futures.ThreadPoolExecutor(2) as pool:
    results = list(pool.map(run, [m for m in MUTANTS if " ".join(sys.argv[1:]) in m[0]]))
for what, verdict in results:
    print(f"{what}: {verdict}")
missed = [r for r in results if not r[1].startswith("caught")]
print(f"{len(results) - len(missed)} of {len(results)} caught")
sys.exit(bool(missed))
