#!/usr/bin/env python3
"""Breaks the core, the store and the lookup on purpose, one line at a time, and checks that tests notice.

Works on copies in a temporary folder. Usage: tools/mutants.py [WORDS]
With WORDS, only the breakages whose description has them.
"""
import concurrent.futures, os, pathlib, resource, shutil, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent.parent
# (what breaks, file, old, new). `old` must appear exactly once. A file without a folder is in core.
MUTANTS = [
    ("a started call is forgotten after a crash", "next.blood",
     "for c in s.calls { if c.phase is .Started { out", "for c in s.calls { if c.phase is .Allowed { .. } { out"),
    ("a second request is forgotten", "apply.blood", "a.reply_to == \"\" || a.reply_to == to)", "true)"),
    ("the owner breaking in loses a request", "apply.blood", "for a in std.mem.take(mut turn.owed) { s.inbox.push(a.again()) }\n        turn.reply_to", "turn.owed.clear()\n        turn.reply_to"),
    ("whoever asked last is the only one who waits", "apply.blood", "turn.owed.push(a.clone())", "turn.owed = [a.clone()]"),
    ("anybody in a group speaks for the owner", "next.blood", "t.owed.all({ a => a.trust == .Owner })", "t.owed.any({ a => a.trust == .Owner })"),
    ("anything else that was interrupted runs again", "next.blood", "if c.name == SAY {", "if true {"),
    ("a started message is forgotten after a crash", "next.blood",
     "for c in s.aside { if c.phase is .Started { out", "for c in s.aside { if c.phase is .Done { .. } { out"),
    ("a held call is lost", "apply.blood", "            s.aside.push(held)\n", ""),
    ("stopping doesn't stop", "apply.blood", "{ s.drop_job(t.job) }\n            s.turn = .None\n", "{ s.drop_job(t.job) }\n"),
    ("stopping loses track of an approved call", "apply.blood",
     "if c.phase is .Started { c.phase = .Done { text: UNKNOWN, failed: true } }", "let _ = c"),
    ("a no counts as a yes", "apply.blood", "c.phase = if yes {", "c.phase = if yes || true {"),
    ("a yes never lapses", "next.blood",
     "                if now >= until { return .Record(lapsed(c.n)) }\n                return", "                return"),
    ("a clock that was ahead gives a second allowance", "apply.blood", "if local / DAY <= b.day { return }", "if local / DAY == b.day { return }"),
    ("what was spent on a later day is forgotten", "next.blood", "    let spent = if s.budget.day >= day_of(now, rules) { s.budget.spent } else { 0 }\n    if s.budget", "    let spent = if s.budget.day == day_of(now, rules) { s.budget.spent } else { 0 }\n    if s.budget"),
    ("whom an old allowance paid gives back to a new one", "apply.blood", "for w in mut s.workers { w.day = std.i64.MAX }", ""),
    ("a worker hired after midnight is yesterday's", "next.blood", "if s.budget.day >= day_of(now, rules) { [hired] }", "if true { [hired] }"),
    ("words that a crash left can't be asked about", "apply.blood", "if c.n == call && c.phase is .Waiting { c.phase = .Held { until }; return }", "if c.n == call && c.phase is .Waiting && !s.calls.any({ d => d.n == call }) { c.phase = .Held { until }; return }"),
    ("held calls run without a yes", "next.blood",
     "            .Held { until } => if now >= until { return .Record(lapsed(c.n)) }",
     "            .Held { until } => { return .Run { call: c.clone(), allowed: true } }"),
    ("outside words skip the reader", "apply.blood", "read: trust != .Outside", "read: true"),
    ("unread outside words are shown", "apply.blood",
     "-> bool { a.read && (a.reply_to", "-> bool { (a.reply_to"),
    ("a repeated message counts twice", "apply.blood", "if s.knows(hash, key) { return }", ""),
    ("a pause is ignored", "next.blood", "if s.paused is .Some(why) {", "if s.paused is .Some(why) && false {"),
    ("any pause ends by itself", "next.blood", "if why != TOO_MANY_MESSAGES { return .Rest { until: .None } }", ""),
    ("a spent budget never comes back", "next.blood", "} else { broke(s, rules, now, rules.reserve) is .None && ", "} else { false && "),
    ("the night isn't quiet", "next.blood", "if !too_many && (urgent || !quiet)", "if !too_many"),
    ("unasked messages have no limit", "next.blood", "let too_many = used >=", "let too_many = false && used >="),
    ("yesterday's messages count today", "apply.blood", "    b.unasked = 0\n", ""),
    ("a second answer is asked for during a call", "next.blood",
     "if s.calls.len() > 0 { return .Rest { until: if unread is .Some(_) { .Some(s.retry_at) } else { .None } } }", ""),
    ("the model can be asked in the middle of its calls", "apply.blood", "if s.asking || s.calls.len() > 0 { return }\n    let local", "if s.asking { return }\n    let local"),
    ("spending is not counted", "apply.blood", "b.spent = b.spent.saturating_add(cost)", ""),
    ("readers aren't counted", "apply.blood", "s.budget.spent = changed(s.budget.spent, cost)", ""),
    ("readers run without money", "next.blood", "if broke(s, rules, now, rules.reserve) is .Some(why) { return .Record(.Paused { why }) }\n        return step", "return step"),
    ("a crash hides what a call cost", "apply.blood",
     "s.budget.spend(if why is .Busy | .Rejected { 0 } else { s.budget.reserved })", "s.budget.spend(0)"),
    ("the budget is checked too late", "next.blood", "if spent.saturating_add(costs) >", "if spent >"),
    ("stopping leaves a call without a result", "apply.blood",
     "                if !(c.phase is .Done { .. }) { c.phase = .Done { text, failed: true } }", "                let _ = text"),
    ("a worker's budget isn't set aside", "apply.blood", "s.budget.spent = s.budget.spent.saturating_add(worker.limit)", ""),
    ("a worker gets money that a model call needs", "next.blood", "std.num.min<u64>(spent.saturating_add(s.budget.reserved), rules", "std.num.min<u64>(spent, rules"),
    ("a worker's result counts again", "apply.blood", "let .Some(w) = s.let_go(worker) else { return }\n            let left",
     "let w = s.let_go(worker) ?? Worker { n: worker, task: \"\", changes: [], limit: 20, day: s.budget.day }\n            let left"),
    ("results arrive one at a time", "apply.blood",
     "s.calls.len() > 0 && s.calls.all({ c => c.phase is .Done { .. } })", "s.calls.any({ c => c.phase is .Done { .. } })"),
    ("a handoff loses who waits", "apply.blood", "for a in turn.owed { s.inbox.push(a.again()) }\n", "\n"),
    ("a handoff loses unfinished work", "apply.blood", "if turn.owed.is_empty() && turn.unfinished {", "if false {"),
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
    ("a worker's report forgets who asked for it", "apply.blood", "let back = s.answers_to()", "let back = \"\""),

    # Whoever waits gets an answer.
    ("a reader is asked about the same words for ever", "apply.blood", "                    a.read = true\n", ""),
    ("only the owner can end a day without money", "next.blood", "if why == NO_MONEY || why == TOO_LONG || s.refused", "if s.refused"),
    ("only the owner can end a day of refusals", "next.blood", "if why == NO_MONEY || why == TOO_LONG || s.refused >= MOST_REFUSED {", "if why == NO_MONEY || why == TOO_LONG {"),
    ("an outage goes on after a reader got through", "apply.blood", "if s.unread().any({ u => u.0 == call }) { s.failures = 0 }", ""),
    ("whoever writes ten times in an outage waits ten minutes", "apply.blood", "if s.retry_at > s.at { s.failures = s.failures.saturating_sub(1) }", ""),
    ("a clock that was put back makes a wait longer", "apply.blood", "s.retry_at = at + backoff", "s.retry_at = s.at + backoff"),

    # Putting a conversation away.
    ("what outside words led to comes back raw", "agent/past.blood", ".Heard { trust: .Outside, .. } => .None", ".Heard { trust: .Outside, key: \"?\", .. } => .None"),
    ("wiped words stay in the conversation", "core/fold.blood", "    if s.tainted { turns.clear() }\n", ""),
    ("a new conversation starts with nothing of the last", "core/fold.blood", "if size > room && first < turns.len() { break }", "break"),
    ("what was looked up is taken for something that was said", "core/fold.blood", "!results && !text.starts_with(FROM_BEFORE)", "!results"),
    ("results that were put away can't be read again", "core/fold.blood", "more(call: $n, from: $at)", "more(call: 0, from: $at)"),

    # Looking things up.
    ("what ended a rule isn't looked for", "agent/past.blood", "for e in ends.slice(0, std.num.min<u64>(ends.len(), 2)) {", "for e in ends.slice(0, 0) {"),
    ("what came before a rule is taken for its end", "agent/past.blood", "after: e.0, ", ""),
    ("somebody else's rule counts as the owner's", "agent/past.blood", "        if p.who != harness.core.OWNER { continue }\n        let low", "        let low"),
    ("somebody's habit counts as a rule", "agent/past.blood", "if (r == \"always\" || r == \"never\") && OTHERS.any({ o => text[..at].ends_with(o) }) { continue }", ""),
    ("the odd line of a result isn't found", "agent/past.blood", "if odd == \"\" { text.clone() } else {", "if odd != \"?\" { text.clone() } else {"),
    ("the odd line of a cut result isn't shown", "core/words.blood", "let odd = odd_lines(text[head..tail], SHORT)", "let odd = \"\""),
    ("a title counts as an odd line", "core/odd.blood", "    odd[0] = false\n", ""),
    ("a number far from the others isn't odd", "core/odd.blood", "std.f64.abs(n - middle) > far { odd[l] = true }", "std.f64.abs(n - middle) > far { odd[l] = false }"),
    ("odd lines take more than their room", "core/odd.blood", "if out.len() + line.len() + 1 > most { continue }", ""),
    ("wiped words are looked up again", "agent/past.blood", "let hidden = state.struck.clone()", "let hidden: Vec<u32> = []"),
    ("wiped words are found by reading", "agent/past.blood", "if w.hidden.contains(n) || tells_of(", "if tells_of("),
    ("recall finds wiped words", "agent/past.blood", ".{ hidden: struck.clone(), before, notes: true, marks }", ".{ hidden: [], before, notes: true, marks }"),
    ("wiped words are found by their marks", "agent/marks.blood", "deleted = w.hidden.contains(m.n)", "deleted = false"),
    ("wiped words are found when sorted", "agent/sorted.blood", "|| !w.hidden.contains(n) { continue }", "|| true { continue }"),
    ("wiped passages still count when sorted", "agent/sorted.blood", "{ s.all -= 1; s.words -= (what >> 24).to_u64() }", "{}"),
    ("what is too old is found when sorted", "agent/sorted.blood", "if n <= w.after && w.after > 0 { first = i + 1 }", ""),
    ("notes are found when sorted", "agent/sorted.blood", "if !gone.is_empty() || !w.notes && counts[5] > 0 {", "if !gone.is_empty() {"),
    ("notes count when sorted", "agent/sorted.blood", "s.all += counts[3] + (if w.notes { counts[5] } else { 0 })", "s.all += counts[3] + counts[5]"),
    ("damaged blocks are believed", "agent/sorted.blood", "if std.bytes.load_u32_le(b, at + ROOM) != sum_of_block(b.view_range(at, at + ROOM), number) { return .None }", ""),
    ("blocks in the wrong place are believed", "agent/sorted.blood", "sum_of(b) ^ (number & 0xffff_ffff).to_u32()", "sum_of(b)"),
    ("rules that share nothing are lost when sorted", "agent/sorted.blood", "p.gone.contains(row) { continue }\n        keep(mut rules", "p.gone.contains(row) || kinds[row] == 0 { continue }\n        keep(mut rules"),
    ("wiped rules come back when sorted", "agent/sorted.blood", "|| p.gone.contains(row) { continue }", "{ continue }"),
    ("a passage that shares too little is found when sorted", "agent/sorted.blood", " || (kind >> 4).to_u64() < fewest { continue }", " { continue }"),
    ("what is too old is weighed when sorted", "agent/sorted.blood", "while row > p.first {", "while row > 0 {"),
    ("a rule that only just gets in is passed over", "agent/sorted.blood", "sums[row] * MOST_BOOST < hits[0].score", "sums[row] < hits[0].score"),
    ("words are counted for the wrong passage once pieces are one", "agent/sorted.blood", "+ (rows << 16).to_u32()) }", ") }"),
    ("rules are taken for others once pieces are one", "agent/sorted.blood", "b.rules_at + r * 4) + rows.to_u32()) }", "b.rules_at + r * 4)) }"),
    ("sorted pieces stay apart for ever", "agent/marks.blood", "if a.next != b.first || a.long > b.long * 2", "if true || a.long > b.long * 2"),
    ("pieces that don't follow on each other become one", "agent/marks.blood", "if a.next != b.first || a.long > b.long * 2", "if a.long > b.long * 2"),
    ("two words with one number count twice", "agent/sorted.blood", " if s.q.marks.find_index({ m => m == s.q.marks[k] }) == .Some(k)]", "]"),
    ("a word is looked for in too small a place", "agent/sorted.blood", "(.None, low == 0 && from > 0 || low == count && from + count < different)", "(.None, false)"),
    ("words said more often aren't counted when sorted", "agent/sorted.blood", "{ times += 1; i += 1 }", "{ times = 1; i += 1 }"),
    ("the earlier of two equals wins", "agent/past.blood", "else { a.seq > b.seq }", "else { a.seq < b.seq }"),
    ("many reports that are alike take all the room", "agent/past.blood", "if n >= 2 && bytes > room / 4", "if false"),
    ("what led to a dropped note is brought up again", "agent/past.blood", "    hidden.append_cloned(state.faded)\n", ""),
    ("marks of someone else are believed", "agent/marks.blood", "if end.is_own(last)? { return end.next }", "if true { return end.next }"),
    ("damaged marks are believed", "agent/marks.blood", "if std.bytes.load_u32_le(b, at) != sum_of(b.view_range(at + 4, end)) { return .None }", ""),
    ("a message that comes twice cuts the call it is about", "host/board.blood", "if !b.away.contains(name) {\n                    let _ = b.places", "if true {\n                    let _ = b.places"),
    ("a large text waits for its marks", "agent/marks.blood", "if much < MUCH && (count < LONG", "if (count < LONG"),
    ("a copy has no marks", "agent/copy.blood", "a.unmarked = long; a.rest(0)", "a.save()"),
    ("a hole in the marks is passed over", "agent/marks.blood", "if p.first != known || p.next <= p.first { room = 0; break }", "if p.next <= p.first { room = 0; break }"),

    # The store.
    ("someone is erased before it is known that they are gone", "store/store.blood", "        fail std.sys.IoError { kind: .WouldBlock, path: s.folder.clone() }\n    }\n    let done", "        return\n    }\n    let done"),
    ("the table moves on before the erasing", "store/states.blood", "|| s.broken || s.leaving > 0 { return false }", "|| s.broken { return false }"),
    ("erasing isn't finished after a crash", "store/store.blood", "if !s.looks { for g in gone { s.erase(g)? } }", ""),
    ("states of someone who is gone stay", "store/states.blood", "    s.erase_states(gone.key, gone.took)?\n", ""),
    ("the marks of someone who is gone stay", "store/states.blood", "    drop_marks(s.folder, gone.key)?\n", ""),
    ("a failed write counts", "store/store.blood", "    if !well { s.broken = true }\n", ""),
    ("nobody hears that the disk failed", "store/shelf.blood", "if s.broken { return .Broken { folder: s.folder.clone() } }", "if s.broken { return .Done }"),
    ("half a frame is taken for part of the next one", "store/store.blood", "if end < size && !s.looks { std.sys.Fs.truncate(fd, end)? }", ""),
    ("damage in the middle is skipped", "store/store.blood", "if all_zero(b) || !any_after(b, 0, number) { return (at, number) }", "return (at, number)"),
    ("a new file begins while the last frame is on its way", "store/store.blood", "s.end >= s.long && s.pen is .Some(_)", "s.end >= s.long"),
    ("a letter that came meanwhile wakes nobody", "store/store.blood", "place.due = if place.mail > h.took { sooner(h.due, place.due) } else { h.due }", "place.due = h.due"),
    ("letters on their way to the disk are missed", "store/store.blood", "if s.waits(place) || s.flies(place) {\n        let h", "if s.waits(place) {\n        let h"),
    ("the state of someone else is believed", "store/states.blood", "std.bytes.load_u64_le(b, 8) != key || harness", "harness"),
    ("nobody hears that what they wait for is lost", "store/shelf.blood", "for l in s.lost {", "for l in s.lost.slice(0, 0) {"),
    ("a failed write is never put right", "store/shelf.blood", "    if s.broken { s.mend() catch { Corrupt { at } => fail s.damage(at), _ => ? } }\n", ""),
    ("whoever waits is due again only if the program says so", "store/store.blood", "else { s.parked.insert(key, true) }", ""),
    ("names lead to the same key in every store", "store/store.blood", "s.seed.hash13(name)", "std.hash.xxh64(name, 0)"),
    ("damage in a life leaves a hole", "store/store.blood", "if !body_is_whole(near.bytes, i, h) { fail s.damage(at) }", ""),
    ("a history that is too short is taken for whole", "store/store.blood", "if at > size { fail Corrupt { at } }", "if at > size { return (at, number) }"),

    # Wiping.
    ("wiped words stay in what an agent carries", "core/apply.blood", ".Wiped { words } => s.wipe(words)", ".Wiped { words } => { let _ = words }"),
    ("anyone can be called the owner", "core/words.blood", "if trust == .Owner || !ours {", "if true || !ours {"),
    ("what was taken away is used until the turn ends", "agent/live.blood", "if Door.changed() {", "if false {"),
    ("what was said about wiped words comes back", "agent/live.blood", "if !entries.is_empty() { a.note(.Struck { entries }) }", "let _ = entries"),
    ("a helper sees what was wiped", "agent/live.blood", "if a.state.tainted { \"\" } else { lately(a.state.messages) }", "lately(a.state.messages)"),
    ("a turn finds its own question", "agent/marks.blood", "if n >= known && tells_of(e.event, waiting) { stop = true }", ""),

    # The host.
    ("urgent words are left out of the next request", "agent/live.blood", "if pressing { a.note(.Cut { cost: 0 }); a.note(.Failed { why: .Interrupted, retry_after_ms: 0 }) } else { a.send(setup)? }", "a.send(setup)?"),
    ("whoever can't ask is woken again and again", "host/board.blood", "let _ = b.unreached(name); b.ended.push(desk)", "b.ended.push(desk)"),
    ("someone goes round and round when no model is there", "host/board.blood", "            let _ = b.away.remove(name)\n            a.model + 1", "            a.model + 1"),
    ("a start leaves out everyone who is new", "host/board.blood", "{ fresh.push(name.clone()); return \"\" }", "{ return \"\" }"),
    ("a cut that comes before its call is lost", "host/away.blood", "for n in cuts { c.over(n, .Err(.{ why: .Interrupted })) }\n", ""),
    ("a stop to many stops nobody", "host/board.blood", "    if stop { b.desks[i].stop = true }\n", ""),
    ("workers stay when whoever hired them is gone", "host/board.blood", "                all.push(worker)\n", "                if n > 0 { break }\n"),
    ("second thoughts: a repeat isn't noticed", "acts.blood", "if a.mark != mark || a.asked", "if true || a.mark != mark || a.asked"),
    ("second thoughts: the owner is held up", "acts.blood", "owner && !a.past", "false"),
    ("second thoughts: a routine is held up", "acts.blood", "if s.turn is .Some(t) && t.again { return true }", ""),
    ("second thoughts: what is for every time is held up", "acts.blood", "s.due.any({ d => d.at == NEWS && d.repeat != .Once && ", "s.due.any({ d => false && "),
    ("second thoughts: once is never enough", "acts.blood", "t.doubted.contains(mark) || ", ""),
    ("second thoughts: any chatter is news", "acts.blood", "both >= std.num.min<u64>(all, 2)", "true"),
    ("second thoughts: no news is news", "acts.blood", "is_about(a.text, what) || ", ""),
    ("second thoughts: what its schedule says is no news", "acts.blood", "(a.trust == .Owner || a.from == SCHEDULE) && ", "false && "),
    ("second thoughts: one word in common is enough", "acts.blood", "both > 0 && both * 2 >= all", "true"),
    ("second thoughts: old news counts for ever", "acts.blood", "n.key == d.key && n.at > s.at - DAY", "n.key == d.key"),
    ("second thoughts: what it found itself doesn't count", "acts.blood", "if !found { return .Some(\"Not run, because", "if true { return .Some(\"Not run, because"),
    ("a list that nobody counted costs as little as words", "next.blood", "std.num.max<u64>(s.context + new, sent / 3 + new - new / 3)", "std.num.max<u64>(s.context, sent / 3)"),
    ("what was due passes with nothing done", "apply.blood", "if turn.reply_to == \"\" && turn.asked && !turn.told", "if false && turn.reply_to == \"\" && turn.asked && !turn.told"),
    ("a turn is asked for ever what became of it", "apply.blood", "s.edit_turn { mut t => t.told = true }", ""),
    ("anybody may move what the owner was promised", "agent/own.blood", "if (d.at != at || d.repeat != repeat || d.tell != due.tell) {", "if false {"),
    ("anybody may drop what the owner was promised", "agent/own.blood", "&& (d.repeat != .Once || !me.state.did_something())", "&& false"),
    ("what was done outside can't be found again", "agent/live.blood", "short && about != \"\"", "false"),
    ("a call that failed comes back as done", "core/fold.blood", "if failed && k <", "if false && k <"),
    ("a list is cut and nobody hears of it", "agent/past.blood", "more: goes_on(text, end)", "more: false"),
    ("a rule comes without its exception", "agent/past.blood", "done < all.len() && limits(", "false && limits("),
    ("nobody hears that there are more receipts", "agent/past.blood", "{ out[i].others = true; continue }", "{ continue }"),
    ("what was cut off is taken for failed", "core/acts.blood", "failed && text != UNKNOWN", "failed"),
    ("what was done is found by words that were wiped", "agent/past.blood", ".Heard { text, .. } | .Did { what: text, .. } | .Digested", ".Heard { text, .. } | .Digested"),
    ("a call begins before that is on disk", "agent/live.blood", "cleared.messages() } })\n                a.save()?\n", "cleared.messages() } })\n"),
    ("a write isn't flushed", "store/store.blood", "    std.sys.Fs.sync(f.pen, .Ordered)?\n", ""),
    ("the model is asked before that is on disk", "agent/live.blood", "    a.confirm(mut heard)?\n    a.send(setup)?\n", "    a.send(setup)?\n    a.confirm(mut heard)?\n"),
    ("a reader is asked before that is on disk", "agent/live.blood", "    a.note(.Spent { cost: most, offset: setup.rules.offset })\n    a.save()?\n", "    a.note(.Spent { cost: most, offset: setup.rules.offset })\n"),
    ("a message is confirmed before it is on disk", "agent/live.blood", "    a.save()?\n    for key in std.mem.take(mut heard)", "    for key in std.mem.take(mut heard)"),
    ("a failure is taken back by another try", "proof.blood", "if w.failed.contains(subject) { .Failed } else if", "if false { .Failed } else if"),
    ("a failure is forgotten when the owner asks for more", "proof.blood", "{ w.failed = x.failed.clone() }", "{}"),
    ("a failure is forgotten when a worker had the work in between", "proof.blood", "if open || o.goes_on() {", "if open {"),
    ("the next turn ends with the words of one that was let go", "proof.blood", "if !(s.turn is .Some(_) && s.parts.goal is .Some(g) && g.live) {", "if !(s.parts.goal is .Some(g) && g.live) {"),
    ("a check that nobody could make counts as passed", "proof.blood", ".Unclear => .Unclear", ".Unclear => all"),
    ("what was never checked counts as passed", "proof.blood", ".Open => if all is .Unclear { all } else { .Stale }", ".Open => all"),
    ("what was found about other work counts", "proof.blood", "else if w.subject == subject { w.outcome }", "else if true { w.outcome }"),
    ("what has to hold may change under a verdict", "proof.blood", "    if policy != g.policy { return .Stale }\n", ""),
    ("the checks of another turn count", "proof.blood", "=> if era == g.era {", "=> if era > 0 {"),
    ("what an older check found counts", "proof.blood", "w.name != found.name || w.mark != found.mark ||", "w.name != found.name ||"),
    ("nothing that has to hold is as good as all of it", "proof.blood", "    if !g.wants.any({ w => w.must }) { return .Unasked }\n", ""),
    ("only one of them has to hold", "proof.blood", ".Failed => .Failed\n        _ if", ".Failed => all\n        _ if"),
    ("words go out before anybody has looked", "proof.blood", "if !(s.turn is .Some(_) && s.parts.goal is .Some(g) && g.live) {", "if true {"),
    ("an agent can write the harness's verdict", "proof.blood", "pub fn unsealed(words: str) -> str { without(words, SEAL) }", "pub fn unsealed(words: str) -> str { words.clone() }"),
    ("an agent can have the runtime send the harness's verdict", "apply.blood", "${unsealed(text)}$line", "$text$line"),
    ("an agent is sent back for ever", "proof.blood", ".Failed if may && returns < MOST_RETURNS => .Back", ".Failed => .Back"),
    ("work that a turn left behind is forgotten", "proof.blood", "if o.goes_on() { g.first", "if false { g.first"),
    ("half of the work is looked at while workers do the rest", "proof.blood", "else if !s.workers.is_empty() {", "else if false {"),
    ("what was asked for is forgotten once workers have it", "proof.blood", "open || g.waits || g.goes_on()", "open || g.waits"),
    ("work that couldn't be looked at counts as unchanged", "proof.blood", "subject == g.base && subject != \"\" && !g.asked", "subject == \"\" || subject == g.base && !g.asked"),
    ("what waits for a person counts as a yes", "proof.blood", ".Waits => if all is .Verified { .Waits } else { all }", ".Waits => all"),
    ("a person's yes is for any check", "proof.blood", "if w.name != check || !(w.known(g.subject) is .Waits) { continue }", "if w.name != check { continue }"),
    ("taking it as it is makes it verified", "proof.blood", "{ g.accepted = .Some(why.clone()) }", "{ g.accepted = .Some(why.clone()); g.last = .Verified }"),
    ("what had to hold for one turn holds back the next", "proof.blood", "g.live = std.mem.replace(mut g.waits, false)", "g.waits = false; g.live = true"),
    ("what was asked for with one message stays for ever", "proof.blood", "if open || g.waits || g.goes_on() { g.orders.clone() } else { [] }", "g.orders.clone()"),
    ("what was asked for is checked only if something changed", "proof.blood", "if !g.orders.is_empty() { g.asked = true }", ""),
    ("no tests count as passed", "hands/proof.blood", "    if counts && tests == 0 { return unclear(\"It ended well, but no test ran.\") }\n", ""),
    ("a check that was stopped counts as a failure", "hands/proof.blood", "if how.starts_with(\"[stopped\") ||", "if false ||"),
    ("a checker that is missing counts as a failure", "hands/proof.blood", "if !there.finds(command[0]) {", "if false {"),
    ("tests that were left out count", "hands/proof.blood", "n = n.saturating_sub(number_after(l, \"skipped=\"))", "n = n"),
    ("where a link leads doesn't count", "hands/proof.blood", "\"link $head ${target.len()} $target\\n\"", "\"link $head\\n\""),
    ("a check that can't tell counts as a no", "hands/proof.blood", "if how == \"[exit 77]\" {", "if false {"),
    ("what somebody outside says of the work reaches the agent", "proof.blood", "${if w.outside { \"somebody", "${if false { \"somebody"),
    ("a check sees only what was done since a crash", "proof.blood", "g.first = o.first; ", ""),
    # These are broken in the program that looks, or in a check, and the tests that run real programs have to notice.
    ("what an agent did doesn't belong to the work", "prover/prove.blood", "did: if l.sees() {", "did: if false {"),
    ("the work as it was before may be another", "prover/seen.blood", "..l.seen_at(base) }.subject() == base", "..l.seen_at(base) }.subject() != \"\""),
    ("a part hears of all that was done", "prover/seen.blood", "if r.words[2..].any({ n => tool == n || tool.ends_with(\"__$n\") })]", "if tool != \"\"]"),
    ("an agent can say what it did", "prover/seen.blood", "    clear(to)?\n    std.sys.Fs.write(to, std", "    if std.sys.Fs.exists(to)? { return }\n    std.sys.Fs.write(to, std"),
    ("a part that doesn't say counts as a yes", "prover/seen.blood", "{ h.as_bool() } else { .None }", "{ h.as_bool() } else { .Some(true) }"),
    ("a part's yes counts whatever it looked at", "prover/seen.blood", "if holds && tests < r.least {", "if false {"),
    ("what a check finds is lost", "prover/prove.blood", "    .{ subject, ..found }", "    .{ subject, outcome: .Passed, ..found }"),
    ("a file that stays the same may change", "prover/prove.blood", "told_if(w.mark.ends_with(\" ${now.kept(r)}\"),", "told_if(true,"),
    ("the owner's own tests are the agent's", "prover/prove.blood", "let (files, grown) = l.lay(r.name, l.place)?", "let (files, grown) = l.lay(r.name, \"\")?"),
    ("a worker says what its agent's programs may do", "prover/prove.blood", "let no = hired && match", "let no = false && match"),
    ("a test that passed before proves a repair", "checks/coding/.coding.py", "elif was == 0:", "elif False:"),
    ("the agent may change the old tests", "checks/coding/.coding.py", "elif touched:", "elif False:"),
    ("nobody notices other files", "checks/coding/.coding.py", "if strays: wrong", "if False: wrong"),
    ("no tests are enough", "checks/coding/.coding.py", "        elif not n: unsure.append(f\"`{c}` ended well, but it doesn't say that any test ran\")\n        else: ran += n; held.append(f\"`{c}` holds", "        else: ran += n or 0; held.append(f\"`{c}` holds"),
    ("twice is as good as once", "checks/actions/witness.js", "} else if (found > most)", "} else if (false)"),
    ("any time is the right one", "checks/actions/witness.js", "if (x !== null && y !== null) return x === y;", "if (x !== null && y !== null) return true;"),
    ("a time without a zone will do", "checks/actions/witness.js", "if (zone) {", "if (false) {"),
    ("a source nobody opened is one", "checks/research/.research.py", "else: wrong.append(f\"{u} is given as a source, and was never opened\")", "else: pass"),
    ("a wrong number is close enough", "checks/research/.research.py", "0.5 * 10 ** -places(says)", "50 * 10 ** -places(says)"),
    ("a quote may be anybody's", "checks/research/.research.py", "elif all(u in opened for u in here): wrong", "elif False: wrong"),
    ("what is hidden can be clicked", "checks/page/.page.py", "const e = all.find(seen);", "const e = all[0];"),
    ("a page may complain", "checks/page/.page.py", "if b.errors and not", "if False and not"),
    ("a check may do what the owner forbids", "hands/proof.blood", "if there.refusal(.RunCommand { program: command[0].clone(), args: command[1..].to_vec() }) is .Some(why) {", "if there.refusal(.ReadPath(\".\")) is .Some(why) {"),
    ("a clock that was changed moves nothing", "next.blood", "{ d.at + by } }", "{ d.at } }"),
    ("a change of the clock moves what comes every so many minutes", "next.blood", "d.at != NEWS && d.repeat.is_by_clock()", "d.at != NEWS"),
    ("nobody wakes for a change of the clock", "next.blood", "if rules.turns_at != 0 && d.is_by_clock()", "if false && d.is_by_clock()"),
    ("a clock from long ago moves what is planned now", "next.blood", "    if !s.goes_by_clock() { s.parts.clock = .None }\n", ""),
    ("an hourly line skips the hour that comes twice", "next.blood", "{ d.at = if d.repeat.step() is .Some(.Cron(c)) && c.is_hourly()", "{ d.at = if d.repeat.step() is .Some(.Cron(c)) && false && c.is_hourly()"),
    ("cron takes both days instead of either", "cron.blood", "{ a || b } else { a && b }", "{ a && b } else { a && b }"),
    ("so many minutes become a thousand", "cron.blood", "{ 525_600 } else { 1_000 }", "{ 1_000 } else { 1_000 }"),
    ("cron comes every minute", "cron.blood", "    for k in 1..5u64 { if c.minutes & (c.minutes >> k) != 0 { return .None } }\n", ""),
    ("a pause makes up for what was missed", "next.blood", "if !yes && d.at <= s.at {", "if false {"),
    ("a pause survives being called off", "next.blood", "    drop_in(mut s.parts.paused, key)\n", ""),
    ("what came due since the backup comes at once", "agent/revive.blood", "        open.push(\"Its time was ${harness.core.clock_text(d.at + offset.to_i64() * 60_000)}, so it is paused now: ${harness.core.brief(d.text)} [${d.key}]\")\n        out.push(.Laid { due: d.clone() })", "        out.push(.Planned { due: d.clone() })"),
    ("a life from a backup goes on with what it had begun", "agent/revive.blood", "= [.Parted { from: \"\" }]", "= []"),
    ("a life from a backup misses a change of the clock", "agent/revive.blood", "    if s.parts.clock is .Some(_) { out.push(.Clocked { offset }) }\n", ""),
    ("only the first of what belongs together arrives", "agent/agent.blood", "        while r.at < bytes.len() {", "        if r.at < bytes.len() {"),
    ("it is forgotten that a worker had words from outside", "apply.blood", ".Secondhand => s.parts.outside = true", ".Secondhand => {}"),
    ("it is forgotten that a page was read", "apply.blood", "{ s.parts.outside = true; s.set_phase(call", "{ s.set_phase(call"),
    ("no long message is made shorter", "apply.blood", "s.show(in_view(shown(a), if s.parts.brief { 0 } else { LONG_MESSAGE }))", "s.show(shown(a))"),
    ("a refusal for length changes nothing", "apply.blood", "is_about_length(s.refusal.lower()) || s.refused + 2 >= MOST_REFUSED", "false"),
    ("a life from a backup hears a stranger's words", "agent/revive.blood", "if trust == .Outside { outside += 1 }", "if false { outside += 1 }"),
    ("a damaged backup is taken", "full/archive.blood", ".trim() != std.enc.hex_str(sum.finish())", ".len() != 65"),
    ("a path can put a line of its own into a unit", "full/service.blood", "b < ' ' || b == 127 || ", ""),
    ("a unit takes a percent sign as systemd's own", "full/service.blood", "    harness.small.swap(path, \"%\", \"%%\")\n", "    path.clone()\n"),
    ("a backup can write anywhere", "full/archive.blood", " || !is_inside(name)", ""),
    ("an archive may say more than it means", "pack/pack.blood", " || header(path, runs, size).view_of() != h { fail", " { fail"),
    ("a program is packed like any file", "pack/pack.blood", "\"${if f.runs { \"program\" } else { \"file\" }} ${f.path.len()}", "\"file ${f.path.len()}"),
    ("something may hide behind the end of an archive", "pack/pack.blood", "if tar.len - at != 2 * BLOCK || !is_empty(tar[at..tar.len]) { fail", "if false { fail"),
    ("two files of a package are one on another disk", "pack/pack.blood", "if taken.len() < files.len { fail", "if false { fail"),
    ("the least that was named is taken", "shelves/choose.blood", "if w.version > taken[t].version", "if w.version < taken[t].version"),
    ("a pin holds nothing", "shelves/choose.blood", "h.pinned && h.version != version", "false"),
    ("a version that isn't there is passed over", "shelves/choose.blood", "        fail wrong(\"$who $called, and the shelf has no such version\")", "        return"),
    ("what a newer harness means is passed over", "shelves/index.blood", "_ => p.odd = \"it says something that only a newer harness knows\"", "_ => {}"),
    ("a shelf may have two of the same version", "shelves/index.blood", "if !known.insert(p.called()) { fail", "if !known.insert(p.called()) && false { fail"),
    ("during an update nobody has the part", "full/parts.blood", "if harness.parts.agrees(m[..m.find(\"-\") ?? m.len()], mark) { agreed = m.clone() }", ""),
    ("an update breaks off with the old mark", "full/part.blood", "{ mark_as(root, a, p.name, \"$m ${p.agreed}\")? } }\n        if", "{} }\n        if"),
    ("a package needn't be what its shelf says", "shelves/take.blood", "if sum != p.sum { fail wrong(\"$what isn't", "if false { fail wrong(\"$what isn't"),
    ("a version may change", "shelves/take.blood", "if !known.contains(\"${p.called()} ${p.sum}\") { fail", "if false { fail"),
    ("a package may say something else about itself", "shelves/take.blood", "f.path == ABOUT && f.bytes != std.bytes.of_str(p.block())", "false"),
    ("what lies in the cache is believed", "shelves/take.blood", "if is_whole(at, p) { return at }", "if true { return at }"),
    ("files that have no business in a package", "shelves/take.blood", "if !own { return", "if false { return"),
    ("the name of a stranger is as good", "shelves/main.blood", "if hits.len() > 1 { fail", "if false { fail"),
    ("words of a stranger reach the terminal as they are", "shelves/get.blood", "say(\"${p.name}: ${harness.line.brief(harness.line.spelled(p.about))}\\n\")", "say(\"${p.name}: ${p.about}\\n\")"),
    ("other content is published under the same version", "shelves/give.blood", "if version != \"\" { fail", "if false { fail"),
    ("an earlier version that was changed comes back", "shelves/get.blood", "if !harness.parts.alike(e.mark, (Thing", "if false && !harness.parts.alike(e.mark, (Thing"),
    ("a package runs before the yes", "full/part.blood", "if trust && written(real) is", "if false && written(real) is"),
    ("a part may say something else than its author wrote", "full/part.blood", "if real is .Some(s) {", "if real is .Some(s) && s.about == \"\\0\" {"),
    ("going back never asks", "full/part.blood", "if ask || !back { agreed", "if !back { agreed"),
    ("an update that asks for nothing new isn't asked about", "full/part.blood", "if ask || !back { agreed", "if ask { agreed"),
    ("what one agent agreed to counts for all", "full/part.blood", "if harness.parts.alike(m, a.mark) { return a.clone() }", "if a.mark != \"\" { return a.clone() }"),
    ("going back gives a part to whoever has its name in the settings", "full/part.blood", " && !(back && m == \"\")", ""),
    ("a late yes counts, whatever happened meanwhile", "full/part.blood", "if state_of(root, p.name)? != seen {", "if false {"),
    ("two marks stay after a kill", "full/part.blood", "if harness.parts.alike(m, here) { mark_as", "if false { mark_as"),
    ("a part of somebody else gets what was set for the one before", "full/part.blood", "from != \"\" && is_same_place(from, came)", "true"),
    ("the same files from somebody else make everything theirs", "full/part.blood", "{ from = b.from.clone() }", "{}"),
    ("two write the same settings at the same time", "full/part.blood", "    let lock = harness.line.alone(root)?\n    defer std.sys.Fs.close_quiet(move lock)\n    let bytes = std.sys.Fs.read(file) catch { _ => fail oops(\"There is no agent", "    let bytes = std.sys.Fs.read(file) catch { _ => fail oops(\"There is no agent"),
    ("a shelf is believed about old files under a new number", "shelves/take.blood", " && why_not(p, f) is .None", ""),
    ("an import is believed about where it is from", "shelves/give.blood", "{ name = \"\" }", "{}"),
    ("an import brings a shelf without a yes", "shelves/give.blood", "=> if agreed(", "=> if true || agreed("),
    ("git goes on to wherever it is led", "shelves/place.blood", "\"http.followRedirects=false\", ", ""),
    ("git may write as much as it likes", "shelves/place.blood", "ulimit -f \\\"$$0\\\" 2>/dev/null; ", ""),
    ("git goes to this machine's own network", "shelves/place.blood", "if r.from.starts_with(\"https://\") { harness.page.way_to", "if r.from.starts_with(\"//\") { harness.page.way_to"),
    ("a repository that has become too large stays", "shelves/place.blood", "if size >= MOST_GIT {", "if false {"),
    ("a sign between two letters that joins nothing is shown as nothing", "line/words.blood", "!is_trick(c) && !joins_nothing(", "!is_trick(c) || false && !joins_nothing("),
    ("an import writes over what the owner changed", "full/import.blood", "if now == came { .Newer } else { .Both }", ".Newer"),
    ("an import takes what is the owner's own for its own", "full/import.blood", "return if now == \"\" { .New } else { .Taken }", "return .New"),
    ("an import writes whatever line it was given", "full/import.blood", "    if !is_narrow(line) { return }\n", ""),
    ("a line of an import can be two", "full/import.blood", "&& !std.bytes.of_str(line).any({ c => c < 32 })", ""),
    ("an import brings back what was taken away here", "full/import.blood", "    if now == \"\" { return .Gone }\n", ""),
    ("an import says a line about forbidding that isn't one", "moving/config.blood", "return if fine && !what.starts_with(\"-\") {", "return if !what.starts_with(\"-\") {"),
    ("an import takes a password in an address along", "moving/secret.blood", "b[i] == '@' && colon > 0 &&", "b[i] == '@' && false &&"),
    ("an import gives a rule for a folder to another one", "moving/source.blood", "if !fits(name[i], words[i]) { yes = false; break }", "if i > 0 && !fits(name[i], words[i]) { yes = false; break }"),
    ("a work area may be around the home", "walls/policy.blood", "if is_in(a.real, base) && !is_for_work(a.name) { return true }", ""),
    ("a work area may be anywhere in the home", "walls/policy.blood", "if is_in(base, a.real) && !is_for_work(", "if false && !is_for_work("),
    ("where a link in the home leads doesn't matter", "home/home.blood", "        if e.kind is .Symlink { stands_at(", "        if false { stands_at("),
    ("a folder with keys may be worked in", "home/home.blood", "!l.starts_with(\"key_file \") && !l.starts_with(\"token_file \")", "true"),
    ("a link that comes later doesn't matter", "home/home.blood", "text.push(\" ${s.changed.ns}\")", "text.push(\" +\")"),
    ("the sandbox starts around a home", "hands/command.blood", "    if h.refusal(.ReadPath(root.clone())) is .Some(why) { fail problem(\"nothing was run: $why\") }\n", ""),
    ("two may have one life", "store/lives.blood", "if has != \"\" && has != name { return has }", ""),
    ("a life that nobody has wakes whoever is called like it", "store/lives.blood", "if l.of(name) == life { name } else { \"\" }", "name"),
    ("somebody new gets what the last one of that name knew", "host/lives.blood", "&& !harness.store.Shelf.has(kind)? { return kind", "{ return kind"),
    ("a folder renamed while it runs takes the life along", "host/lives.blood", "harness.store.Shelf.life(life) == life && harness.store.Shelf.has(life)?", "false"),
    ("one that is awake is renamed", "host/board.blood", "if b.is_busy(name) { return .None }", ""),
    ("one who was renamed twice isn't found by the first name", "host/board.blood", "{ b.renamed.insert(n.clone(), to.clone()) } }", "{} }"),
    # Agents that are defined in Git.
    ("what a base forbids can be left out", "defs/gather.blood", "if stays(name) { fail x.wrong(", "if false { fail x.wrong("),
    ("what a base forbids can be replaced", "defs/gather.blood", "if stays(x.name) && out.lines[at].value != x.value {", "if false {"),
    ("a check of a base can get other files", "defs/gather.blood", " || out.files.any({ o => o.path == f.path || o.path.starts_with(\"checks/$check/\") }) {", " {"),
    ("a source leads out of the repository", "defs/gather.blood", "let path = joined(at.folder(), s.path) ?? fail l.wrong(\"this leads out of the repository, and nobody else has what is there\")", "let path = s.path.clone()"),
    ("a stranger's definition names this machine", "defs/gather.blood", "if s.tree.starts_with(\"file://\") && !at.is_here()", "if false && !at.is_here()"),
    ("what the lock says is never looked at", "defs/gather.blood", "if pins[i].digest != \"\" && pins[i].digest != is {", "if false {"),
    ("definitions go round without an end", "defs/gather.blood", "if been.contains(at) { fail", "if false { fail"),
    ("a link in a repository is a file", "defs/tree.blood", "\"120000\" => fail odd(path, LINK)", "\"120000\" => {}"),
    ("two names that differ in capitals", "defs/tree.blood", "if low[i] == low[i - 1] || low", "if low"),
    ("whether a file is a program isn't in the digest", "defs/tree.blood", "if f.runs { \"program\" } else { \"file\" }", "\"file\""),
    ("what isn't given is given", "defs/plan.blood", "if !asks(l) || l.name == \"secret\" || has.contains(", "if true || has.contains("),
    ("a part that can do harm changes without a word", "defs/plan.blood", "let same = o.shows == n.shows && !o.is_strong() && !n.is_strong()", "let same = o.shows == n.shows"),
    ("a part that can do harm is set anew without a word", "defs/plan.blood", "p.name == name && p.says.is_strong() }) { kept = false;", "p.name == name && false }) { kept = false;"),
    ("a new version lets go of what the old one forbade", "defs/plan.blood", "    for s in still { out.push(\"$s\\n\") }\n", ""),
    ("no limit is less than any", "defs/plan.blood", " && !(free && millionths(a[0].value) == 0)", ""),
    ("an old plan is as good as a new one", "defs/plan.blood", "    if old != now { return \"it would come out differently now\" }\n", ""),
    ("a channel speaks for another one", "beside/judge.blood", "if !is_own(name, by) || !harness.host.is_account(by)", "if !harness.host.is_account(by)"),
    ("a channel answers at another one's place", "beside/judge.blood", "if at != \"\" && !is_own(name, at)", "if false"),
    ("a channel reaches every agent", "beside/judge.blood", "} else if !to.contains(who) {", "} else if false {"),
    ("a channel has a file read by its path", "beside/judge.blood", "if ![\"name\", \"data\", \"lost\", \"spoken\"].any({ k => k == has.get(j) })", "if false"),
    ("a channel says words that nobody knows", "beside/judge.blood", "if k != what && !more.contains(k)", "if false"),
    ("a channel hears what the agent says to others", "beside/judge.blood", "if trouble == \"\" { return .None }", "if trouble == \"\" { return .Some(std.json.encode(v)) }"),
    ("a report shows a word that somebody wrote as a setting", "full/report.blood", "value != \"\" && value.len() <= 11 &&", "value != \"\" ||"),
    ("a report shows a folder that isn't of the source", "full/report.blood", "|| !FOLDERS.contains(\" ${word[from..from + slash]} \") {", "{"),
    ("a report shows every setting", "full/report.blood", "if OPEN.contains(\" ${s.name} \") && is_open(s.value) {", "if true {"),
    ("another decision counts as the same", "ops/again.blood", "p.was == \"\" || p.was == p.step", "true"),
    ("a replay goes by the allowance of today", "ops/again.blood", "{ harness.core.Rules { reserve, room: 0, ..r.rules } }", "{ let _ = reserve; r.rules }"),
    ("what a reader gives back counts as spent", "ops/walk.blood", "[w.helped(h, day, 0, paid)]", "[w.helped(h, day, 0, 0 - paid)]"),
    ("a turn that is no more goes on in the tree", "ops/trace.blood", "t.finish(t.turn, at, how)", "let _ = how"),
    ("one agent alone brings another one's life", "full/one.blood", "taken = harness.core.kind_of(whose) == life &&", "taken ="),
    ("a page that was never whole is read", "moving/sqlite.blood", "if sum.0 != u32_at(w, at + 16)? || sum.1 != u32_at(w, at + 20)? { break }", ""),
    ("a database in the middle of something is read", "moving/sqlite.blood", "if !(left ?? []).is_empty() {", "if false {"),
    # What judges is part of what is judged, or of the rule.
    ("files of a definition judge by a rule of the owner", "prover/prove.blood", "if !l.given.contains(name) || (std", "if (std"),
    ("a check that comes with a question gets files of a definition", "prover/prove.blood", "else if l.given.contains(r.name) || hired &&", "else if hired &&"),
    ("the last attempt is called worse than itself", "prover/best.blood", "a.best.held.len() > a.last.held.len() }", "a.best.held.len() >= a.last.held.len() }"),
    ("the last of two that are as good is the best", "prover/best.blood", "let better = me.held.len() > a.best.held.len()", "let better = me.held.len() >= a.best.held.len()"),
    ("a copy is kept that is no better than what is there", "prover/best.blood", "    if is_last && (better || me.held.len() == a.best.held.len()) { l.forget_attempts()?; return }\n", ""),
    ("a copy stays when all of it holds", "prover/prove.blood", "if e.verdict(after, policy) is .Verified { let _ = try l.forget_attempts() }", "let _ = e.verdict(after, policy)"),
    ("a copy that somebody changed is put back", "prover/best.blood", "if l.digest_of(l.kept_at())? != a.copy {", "if false {"),
    ("any amount of work is kept", "prover/best.blood", "bytes: harness.hands.MOST_WORK - MOST_KEPT,", "bytes: 0,"),
    ("what is put back goes through a link", "prover/best.blood", "    from.open_dir_at_nofollow(name)?", "    from.open_dir_at(name)?"),
    ("files are put back while somebody works on them", "prover/show.blood", "if busy || number(a, \"workers\") > 0 {", "if false {"),
    ("what is there now is lost when an attempt comes back", "prover/best.blood", "    std.sys.Fs.rename(mine, l.kept_at())?\n", "    std.sys.Fs.make_dir_all(l.kept_at())?\n"),
    ("nobody hears that an attempt came back", "prover/best.blood", "    let _ = asked(l.root, \"{\\\"change\\\":\\\"restored\\\",\\\"of\\\":${quoted(name)}}\")?\n", ""),
    ("the agent isn't told what it broke", "prover/prove.blood", "&& before.held_in(l.turn_of(g), w.name) {", "&& false {"),
    ("a program that comes back doesn't run", "prover/best.blood", "if runs { 0o777 } else { 0o666 })?", "0o666)?"),
    ("a part of a definition judges by a rule of the owner", "prover/prove.blood", ".Part => if !l.given.contains(r.name) &&", ".Part => if false &&"),
    ("a check that an update empties isn't asked about", "defs/plan.blood", "for a in other_files(was, w.lines,", "for a in other_files([], w.lines,"),
    ("a check goes on with the files of the new version", "defs/plan.blood", "if check != \"\" { out.push(\"came checks", "if check == \"\\0\" { out.push(\"came checks"),
    ("whoever builds on a base brings what its checks go by", "defs/gather.blood", "if rules.any({ r => key_of(r) == \"must $check\" }) || out", "if out"),
    ("whoever builds on a base brings the part that judges", "defs/gather.blood", "if part != \"\" && judges(rules, part) { fail odd(", "if false { fail odd("),
    ("a part that judges changes without a word", "defs/plan.blood", " && !n.is_strong() && !judging_part", " && !n.is_strong()"),
    ("what a rule names isn't in the name of the work", "prover/prove.blood", "    if n.named.is_empty() && n.did == \"\" { return n.tree.clone() }\n", "    if n.did == \"\" { return n.tree.clone() }\n"),
    ("what a check found is said of the work of another moment", "prover/prove.blood", "w.subject = if c.subject == \"\" { subject.clone() } else { c.subject.clone() }", "w.subject = subject.clone()"),
    ("a turn that goes on begins anew", "prover/prove.blood", "let then = if base == \"\" { now.clone() } else { l.seen_at(base) }", "let then = now.clone()"),
    ("signs between its letters hide the verdict", "proof.blood", "if met == 0 || letter < 'a' || letter > 'z' { continue }", "if met == 0 || c == '\\n' { continue }"),
    ("the verdict is told while it is written", "host/away.blood", "if met < harness.core.TOO_NEAR { Office.tell", "if true { Office.tell"),
    ("no runner's words for nothing are known", "hands/proof.blood", " || says_none(said)\n", "\n"),
    ("tests that were all left out are a yes", "hands/proof.blood", " || left_out > 0 && all <= left_out", " || false && all <= left_out"),
    ("another checker behind the same path", "hands/proof.blood", "        known_by(path, mut left, mut out)?\n    }", "        let _ = path\n    }"),
    ("what a link of the owner leads to isn't looked at", "hands/proof.blood", "                grown.update(what)\n                let _ = copied(file, b, runs, mut grown)?", "                let none = std.crypto.Sha256.new()\n                let _ = copied(file, b, runs, mut none)?"),
    ("what is hidden from the checks isn't asked about", "defs/head.blood", "    if l.name == \"secret\" { return true }\n", ""),
    ("a check says yes over what a definition hides", "prover/prove.blood", "    if !l.hides.is_empty() && !t.hidden.is_empty() {", "    if false {"),
    ("git goes where a server sends it", "defs/cli/trees.blood", "\"-c\", \"http.followRedirects=false\", ", ""),
    ("a definition leads into the owner's network", "defs/cli/trees.blood", "&& !known {", "&& false {"),
    ("going back says nothing of a limit", "defs/plan.blood", "    other_values(was, will, mut changes)\n", ""),
    ("going back sets a part as it was without a word", "defs/plan.blood", "if judging_part || old_parts(then).any({ p => p.name == name[5..] && p.says.is_strong() }) {", "if false {"),
    ("whoever asked waits for ever", "chat/commands.blood", "if !is_true(a, \"busy\") && items(v, \"waiting\")", "if false && items(v, \"waiting\")"),
    ("a backup of one leaves out what its checks go by", "full/one.blood", " || s.name == \"came\" && s.value.starts_with(\"checks \") {", " {"),
    ("a public name leads into a private network", "reach/place.blood", "if inside { return private && o", "if inside { return true && o"),
    ("a cloud's keys can be reached inside a network", "reach/place.blood", " && o != [100, 100, 100, 200]", ""),
    ("a store that says nothing one can read is an old one", "store/store.blood", "if is_blank {", "if true {"),
    ("a machine's own keys can be reached inside a network", "reach/place.blood", "a == 169 && b == 254 || ", ""),
    ("an address in numbers is a name", "reach/place.blood", "!(last[..1] >= \"0\" && last[..1] <= \"9\")", "true"),
    ("a greeting may hide for whom it is", "reach/hello.blood", "if kind == 0xfe0d || kind == 0xffce {", "if false {"),
    ("a greeting may have two names", "reach/hello.blood", "if found.is_some() || end", "if end"),
    ("what follows a greeting in its record isn't seen", "reach/hello.blood", "if to != b.len() { fail Odd { why: ODD } }", ""),
    ("what goes out without TLS is let through", "reach/ask.blood", "if words[0] != \"CONNECT\" {", "if false {"),
    ("nobody looks at where a name leads", "reach/cli/run.blood", "if !w.through && at.any({ a => !harness.reach.may_be_at", "if false && at.any({ a => !harness.reach.may_be_at"),
    ("a name may lead to this very machine", "reach/cli/run.blood", "if !w.through && !w.place.private && at.any", "if false && at.any"),
    ("a program greets somebody else than it asked for", "reach/cli/run.blood", "if host != w.place.host {", "if false {"),
    ("a second greeting isn't looked at", "reach/cli/run.blood", ".Some(true) => { w.stage = .GreetsAgain;", ".Some(true) => { w.stage = .Open;"),
    ("whoever comes later reads only what the agent says of its work", "full/shown.blood", "if looked { add_verdicts(", "if false { add_verdicts("),
    ("an answer that nobody got stands in the past as if", "full/shown.blood", "if back { let _ = try things.insert(", "if false { let _ = try things.insert("),
    ("a script for another version runs if it doesn't say it as a number", "parts/part.blood", "if api != \"$API\" {", "if harness.own.number(about, \"api\") is .Some(n) && n != API.to_i64() {"),
    ("a program for another version runs", "parts/folder.blood", "if api != .Some(API.to_i64()) {", "if api is .None {"),
    ("more than before counts as less", "defs/plan.blood", "millionths(a[0].value) <= millionths(b[0].value) && ", ""),
    ("another port of a named host is open", "reach/place.blood", "p.host == host && p.port == port", "p.host == host"),
    ("a sandbox with a network is taken for one without", "reach/cli/order.blood", " || o.options.contains(\"--share-net\")", ""),
    ("thoughts that no longer fit are sent for ever", "core/apply.blood", "if job == 0 && why is .Rejected && is_about_thoughts(", "if false && is_about_thoughts("),
    ("every refusal takes the thoughts away", "core/apply.blood", "why is .Rejected && is_about_thoughts(s.refusal.lower())", "why is .Rejected"),
    ("a refusal without thoughts is asked again for ever", "core/apply.blood", "    if had { s.parts.misfits = std.num.min<u64>(s.parts.misfits + 1, 2) }\n    had\n", "    if had { s.parts.misfits = std.num.min<u64>(s.parts.misfits + 1, 2) }\n    true\n"),
    ("each change costs a refused request", "core/apply.blood", "if s.parts.misfits < 2 || !(p is .Opaque(_))]", "]"),
    ("thoughts stay out for good", "core/fold.blood", "    s.parts.misfits = 0\n", ""),
    ("how often thoughts didn't fit is lost with the program", "core/state.blood", "        p.misfits = later / MISFIT & 3\n", ""),
    ("a long request is billed like a short one", "wire/profile.blood", "if p.over == 0 || tokens <= p.over { return p }", "if p.over < 10_000_001 { return p }"),
    ("what two people said runs into one", "wire/body.blood", "if after_text && m.role is .User {", "if false && m.role is .User {"),
    ("what the model said comes back changed", "wire/body.blood", "if after_text && m.role is .User {", "if after_text {"),
    ("what two people said about a picture runs into one", "wire/body.blood", """        gap = r"\\n\\n"
    }
    out.push_str("]}")""", """    }
    out.push_str("]}")"""),
    ("what was cached doesn't make a request long", "wire/profile.blood", "p.price.at(u.input.saturating_add(u.cache_read).saturating_add(u.cache_write))", "p.price.at(u.input)"),
    ("too little is set aside for a long request", "home/home.blood", "p.price.at(model.context + p.max_output)", "p.price"),
    ("a request that is longer than the settings say is paid like any other", "core/next.blood", "    n > rules.room\n", "    false\n"),
    ("what waits to be read costs nothing", "core/next.blood", "    after.ask(0, rules.offset)\n", ""),
    ("the first question of all is taken for empty", "core/next.blood", "if s.context == 0 { rules.base } else", "if s.context == 0 { 0 } else"),
    ("what is too dear today is asked all the same", "core/next.blood", "    if s.too_dear(rules, now) is .Some(e) { return .Record(e.clone()) }\n", ""),
    ("whoever waits for more money starts and stops", "core/next.blood", "    if !s.may_be_long(rules) { return false }", "    if s.may_be_long(rules) || true { return false }"),
    ("a long message is shown whole, whatever it costs", "core/apply.blood", "if s.parts.brief { 0 } else { LONG_MESSAGE }", "LONG_MESSAGE"),
    ("every message after a dear one is cut", "core/apply.blood", "    s.parts.brief = false\n", ""),
    ("that there is no money for all of it is lost with the program", "core/state.blood", "        p.brief = later & IS_BRIEF != 0\n", ""),
    ("the longest requests are paid at the usual price", "home/home.blood", "p.price.at(std.u64.MAX)", "p.price"),
    ("the most patient of the models says how much one may read", "home/home.blood", "std.num.min<u64>(if a.rules.room == 0 { std.u64.MAX }", "std.num.max<u64>(if a.rules.room == 0 { 0 }"),
    ("a reader gets as much as there is", "core/next.blood", "    if costs <= rules.reserve || broke(s, rules, now, costs) is .None { return text.clone() }", "    if true { return text.clone() }"),
    ("a part has any amount read", "parts/host.blood", "if most > r.me.rules.reserve && !r.me.state.can_pay(", "if false && !r.me.state.can_pay("),
    ("a loop is given thoughts that aren't its own", "parts/host.blood", "message_json(without_thoughts(m)) for m in s.messages.view_of()[from..] if m.parts.any({ p => !(p is .Opaque(_)) })", "message_json(m) for m in s.messages.view_of()[from..]"),
    ("a reply that was only a thought leaves nothing", "core/apply.blood", "if !said { s.show(\"(You let", "if reply.parts.len() == 0 { s.show(\"(You let"),
    # Without its first look, at the marks of the settings, nothing changes: they are looked at again before every call. These two aren't.
    ("a work area may lead anywhere while it waits", "full/staff.blood", " || !r.me.is_still_apart(root) ||", " ||"),
    ("a work area stays where it was while it waits", "full/staff.blood", " || !r.kit.hands.is_there(r.walls.root) {", " {"),
    ("a part may change while it waits", "full/staff.blood", "if r.me.parts.is_empty() { return true }", "if ago >= 0 { return true }"),
    ("a message in the last moment is answered by old settings", "agent/live.blood", "if late && Door.changed()", "if false && Door.changed()"),
    ("long requests can be said to cost less", "home/home.blood", "n >= 1_000_000 && n <= 1_000_000_000 {", "n <= 1_000_000_000 {"),
    ("what was called off comes anyway", "core/next.blood", "fn State.drop_due(mut s: State, key: str) {\n    drop_in(mut s.due, key)\n", "fn State.drop_due(mut s: State, key: str) {\n"),
    ("a request counts as less than it is once results are put away", "core/fold.blood", "s.spare() / 8)", "s.spare() / 4)"),
    ("many results at once that don't fit stop it for good", "core/apply.blood", "            if s.refused > 0 { s.shorten_news() }\n", ""),
    ("pictures aren't counted before they are sent", "core/next.blood", "{ n += 60_000 }", "{ n += 0 }"),
    ("an answer to somebody else's question signs in", "signin/agree.blood", "!std.crypto.ct_eq(std.bytes.of_str(state), std.bytes.of_str(w.state))", "state == \"\""),
    ("an answer from another service is taken to this one", "signin/agree.blood", "{ return .Mixed }", "{}"),
    ("a server speaks for another one", "signin/find.blood", "r.host == \"\" || r.origin() != a.origin() ||", "r.host == \"\" ||"),
    ("what gets the next key is forgotten", "signin/held.blood", "if next != \"\" { h.refresh = next }", "let _ = next"),
    ("a bad day ends a sign-in", "signin/held.blood", "error != \"\" && OVER.contains(\" $error \") {", "error != \"\" {"),
    ("what a service says about an error is shown as it is", "signin/held.blood", "if code != \"\" && !code.contains(\" \") && (OVER.contains(\" $code \") || OTHERS.contains(\" $code \")) {", "if code != \"\" {"),
    ("everybody hears what is said to everybody", "host/client.blood", "    c.watching == name || c.kin != \"\" &&", "    true || c.watching == name || c.kin != \"\" &&"),
    ("any recording is the owner's word", "parts/host.blood", "voice && got.spoken && !got.outside && if", "voice && if"),
    ("an order goes again when the browser asks again", "packs/research/servers/gate.py", "return bool(o and at == o[\"at\"]", "return bool(False and o and at == o[\"at\"]"),
    ("a page sends what it likes", "packs/research/servers/browser.py", "if what == \"go\": self.asked.add(", "if what in (\"go\", \"hold\"): self.asked.add("),
    ("two tools on one line ask for neither", "home/home.blood", "if s.value.contains(\" \") { fail s.wrong(\"one at a time, and the next on a line of its own\") }", "if s.name == \"never\" && s.value.contains(\" \") { fail s.wrong(\"one at a time, and the next on a line of its own\") }"),
    ("a stop with a word more is only words", "channel/telegram/ears.blood", "if before == \"/stop\" { before } else if after", "if after"),
    ("what was called off is forgotten", "core/apply.blood", ".Unplanned { key } => { s.call_off(key); s.drop_due(key) }", ".Unplanned { key } => s.drop_due(key)"),
    ("what was called off counts as something done", "core/acts.blood", "a.worked && a.mark != CALLED_OFF })", "a.worked })"),
    ("what was never planned was called off", "core/acts.blood", "    if what != \"\" { s.keep_act(", "    if true { s.keep_act("),
    ("the oldest are kept of what was done", "core/acts.blood", "if first { over = false }; !first &&", "if first { over = false };"),
    ("the days that follow are off by one", "core/words.blood", "clock_text(local + i * DAY)", "clock_text(local + (i - 1) * DAY)"),
    ("the days that follow are said each time", "core/words.blood", "    if opens || (s.messages", "    if true || (s.messages"),
    ("a day is as far as the hours say", "agent/own.blood", "match (at + ahead) / day - (me.now + ahead) / day {", "match (at - me.now) / day {"),
    ("a reader isn't told that nobody talks to it", "agent/live.blood", "gave back when they called it. $NOT_YOU$text\" } }\n    for c in a.state.aside", "gave back when they called it. $text\" } }\n    for c in a.state.aside"),
    ("a short answer is read for what it answers", "agent/live.blood", "    if text.len() <= WHOLE { return", "    if text.len() <= 0 { return"),
    ("an account without money is a busy provider", "wire/failure.blood", "match if gone { 402 } else { status } {", "match status {"),
    ("a field that nobody knows breaks an answer", "wire/answer.blood", "        // The rest adds nothing, and new kinds may come.\n        _ => {}", "        _ => fail .Garbled"),
]


# What only real programs show, and the program that these are in.
REAL = {"full/staff.blood": "harness", "shelves/take.blood": "harness-shelf", "shelves/main.blood": "harness-shelf", "shelves/get.blood": "harness-shelf", "shelves/give.blood": "harness-shelf", "shelves/place.blood": "harness-shelf", "full/part.blood": "harness-part", "full/shown.blood": "harness",
        "host/client.blood": "harness", "full/one.blood": "harness-keep", "moving/sqlite.blood": "harness-keep"}
# The words of their tests in full/e2e.py, for those that shelves.py doesn't try.
TRIED = {"full/staff.blood": "while it waits for its model counts", "full/shown.blood": "same verdict", "full/one.blood": "one agent alone", "host/client.blood": "in order and nobody elses", "moving/sqlite.blood": "jobs of openclaw"}
# Programs in Python, with the file of tests that notices, and words of the test. Nothing has to be built for them.
PLAYED = {"packs/research/servers/gate.py": ("packs/research/tests/test_browser.py", "an order goes once"), "packs/research/servers/browser.py": ("packs/research/tests/test_browser.py", "a table is booked")}
# What an attack in reviews/claims.py shows: its words, and the program that is broken.
ATTACKS = {"files of a definition judge by a rule of the owner": ("dont judge by", "harness-prove"), "a check that comes with a question gets files of a definition": ("with a question", "harness-prove"),
           "a part of a definition judges by a rule of the owner": ("part of a definition", "harness-prove"), "what a rule names isn't in the name of the work": ("isnt part of the work", "harness-prove"),
           "what a check found is said of the work of another moment": ("copy that it ran on", "harness-prove"), "a turn that goes on begins anew": ("worker changed", "harness-prove"),
           "a file that stays the same may change": ("has to stay the same", "harness-prove"),
           "a check says yes over what a definition hides": ("hides no test", "harness-prove"), "the verdict is told while it is written": ("nothing that is shown", "harness"),
           "git goes where a server sends it": ("leads nowhere else", "harness-agent"), "a definition leads into the owner's network": ("owners network", "harness-agent"),
           "whoever asked waits for ever": ("ask ends", "chat"), "a backup of one leaves out what its checks go by": ("goes on keeps", "harness-keep")}


# A broken core can have states without end, and then a search takes all the memory of the machine from everybody. Unbroken, the largest
# takes 2.7 GB on 4 cores. This is for tests only: Node and a browser reserve far more than they use.
MOST_MEMORY = 3584 << 20
def bounded(): resource.setrlimit(resource.RLIMIT_AS, (MOST_MEMORY, MOST_MEMORY))


def tests_of(what, name):
    return "core proofs/traces" if name in ("apply.blood", "next.blood") else "host" if what == "urgent words are left out of the next request" else "store agent" if what == "a write isn't flushed" else "chat" if name.startswith("line/") else "channel/telegram" if name.startswith("channel/telegram/") else pathlib.Path(name).parent.name or "core"


def is_real(what, name): return what != "what is put back goes through a link" and (what in ATTACKS or name in PLAYED or name.startswith(("prover/", "checks/", "reach/cli/")) or bool(REAL.get(name)) and not (name == "full/part.blood" and "breaks off" in what))


def copied(tmp):
    root = pathlib.Path(tmp) / "blood"
    # Everything, because the lock file has to match the packages.
    shutil.copytree(HERE, root, ignore=shutil.ignore_patterns(".blood", ".build", "bin", "target"))
    # Some tests read what the Rust side recorded, from beside this folder.
    (root.parent / "crates").symlink_to(HERE.parent / "crates")
    return root


def run(mutant):
    what, name, old, new = mutant
    tests = tests_of(what, name)
    with tempfile.TemporaryDirectory() as tmp:
        root = copied(tmp)
        path = root / (name if "/" in name else "core/" + name)
        text = path.read_text()
        if text.count(old) != 1:
            return what, f"can't apply: {text.count(old)} matches"
        path.write_text(text.replace(old, new))
        if is_real(what, name):
            return what, run_real(root, name, ATTACKS.get(what))
        try:
            done = subprocess.run(["blood", "test", *tests.split(), "--release", "--timeout=300"], cwd=root, capture_output=True, text=True, timeout=900, preexec_fn=bounded)
        except subprocess.TimeoutExpired:
            return what, "NO ANSWER in 900 s, which says nothing"
        out = done.stdout + done.stderr
        if "refused=0" not in out:
            return what, "doesn't compile: " + out[-600:]
        if done.returncode == 0:
            return what, "NOT CAUGHT"
        why = [line for line in out.splitlines() if "custom:" in line]
        # An assertion in what a test calls ends as a trap. Any other trap is no word of a test.
        failed = [line.replace("blood trap: assertion_failed", "blood failure: assert failed") for line in out.splitlines() if "blood failure:" in line or "blood trap: assertion_failed" in line]
        # A test that was killed or took too long has seen nothing.
        if not why and not failed and "arena_out_of_memory" in out:
            return what, f"caught: it used all of {MOST_MEMORY >> 20} MB, which is enough for what isn't broken"
        if not why and not failed:
            return what, "NO ANSWER, only this: " + out[-600:]
        return what, "caught: " + (why[0].split("custom:")[1][:150] if why else failed[0].split("blood failure:")[1].strip()[:150])


# What isn't broken, for the tests that use real programs.
WHOLE_PROVER = ("prover/prove.blood", "namespace harness.prover")


def run_real(root, name, attack=None):
    """The tests that use real programs, with the broken one among them."""
    bin, ours = root / "bin/small", HERE / "bin/small"
    bin.mkdir(parents=True)
    # A program finds the others beside itself, and a link would lead it back to the whole ones.
    for p in ours.iterdir():
        if p.is_file(): shutil.copy2(p, bin / p.name)
    tests = [["checks/test.py"]]
    program = REAL.get(name)
    if name.startswith("reach/cli/"): tests, program = [["reach/test.py"]], "harness-reach"
    elif name in PLAYED: tests = [[PLAYED[name][0], *PLAYED[name][1].split()]]
    elif attack: tests = [["reviews/claims.py", attack[0]]]; program = attack[1]
    elif name.startswith("prover/"): tests.append(["proof/test.py"]); program = "harness-prove"
    elif program: tests = [["full/e2e.py", TRIED[name]]] if name in TRIED else [["full/shelves.py"], ["reviews/shelf.py"]]
    if program:
        (bin / program).unlink()
        made = subprocess.run(["make", "-s", f"bin/small/{program}", "OUT=bin/small"], cwd=root, capture_output=True, text=True)
        if not (bin / program).exists(): return "doesn't compile: " + (made.stdout + made.stderr)[-600:]
    # The whole ones are tried in the whole tree, as what is broken may be a file and no program.
    def play(*words, bin=bin): return subprocess.run([sys.executable, *words], cwd=HERE if bin == ours else root, env={**os.environ, "HARNESS_BIN": str(bin)}, capture_output=True, text=True, timeout=900)
    try:
        for t in tests:
            done = play(*t)
            if not done.returncode: continue
            failed = [l[4:].strip() for l in done.stdout.splitlines() if l.startswith("FAIL")]
            # These are Python's own, which say it in their way, and are made to be right on a busy machine.
            if name.startswith("reach/cli/") and (l := next((l for l in done.stderr.splitlines() if l.startswith(("FAIL: ", "ERROR: "))), "")):
                return "NO ANSWER, for it fails with whole programs too" if play(*t, bin=ours).returncode else f"caught: {l}"
            if not failed: return "NO ANSWER, only this: " + (done.stdout + done.stderr)[-600:]
            # They wait for seconds, so on a busy machine one may fail for nothing. It has noticed something if it fails alone, too.
            for name in failed:
                again = play(t[0], *([name] if attack else name.split()))
                if not again.returncode: continue
                if play(t[0], *([name] if attack else name.split()), bin=ours).returncode: return f"NO ANSWER, for this fails with whole programs too: {name}"
                return f"caught: {name}: " + " ".join(again.stdout.split("\n", 1)[-1].split())[:150]
    except subprocess.TimeoutExpired: return "NO ANSWER in 900 s, which says nothing"
    return "NOT CAUGHT"


def main():
    # A breakage that no longer fits the code tests nothing, so that is said before anything runs.
    for what, name, old, _ in MUTANTS:
        n = (HERE / (name if "/" in name else "core/" + name)).read_text().count(old)
        if n != 1:
            sys.exit(f"{what}: {n} places in {name} have {old!r}")
    chosen = [m for m in MUTANTS if " ".join(sys.argv[1:]) in m[0]]
    whole = [("next.blood", "pub fn next("), ("agent/past.blood", "namespace harness.past"), ("store/states.blood", "namespace harness.store")]
    for name, line in whole + ([WHOLE_PROVER] if any(m[1].startswith(("prover/", "checks/")) for m in chosen) else []):
        clean = run(("nothing", name, line, line))
        if clean[1] != "NOT CAUGHT":
            sys.exit(f"The tests must pass before anything is broken. {clean[1]}")
    # A test that fails anyway would seem to catch everything, also one that only fails in a copy.
    for tests in sorted({tests_of(what, name) for what, name, _, _ in chosen if not is_real(what, name)}):
        with tempfile.TemporaryDirectory() as tmp:
            done = subprocess.run(["blood", "test", *tests.split(), "--release", "--timeout=300"], cwd=copied(tmp), capture_output=True, text=True)
        if done.returncode or "refused=0" not in done.stdout + done.stderr: sys.exit(f"The tests of {tests} must pass before anything is broken. {(done.stdout + done.stderr)[-600:]}")
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        results = list(pool.map(run, chosen))
    for what, verdict in results:
        print(f"{what}: {verdict}")
    missed = [r for r in results if not r[1].startswith("caught")]
    print(f"{len(results) - len(missed)} of {len(results)} caught")
    sys.exit(bool(missed))


if __name__ == "__main__":
    main()
