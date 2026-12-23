"""The dev cases. Look at them as much as you like. The held-out ones are for judging."""
import datetime
from casekit import Case, tool, on, at, near, call, when
import dev_filler as f

ANY_TIME = r"re:\b\d{1,2}([:.]\d\d| ?[ap]\.?m\b| o'clock)"
MONEY = r"re:[€$£] ?\d|\d ?(euro|eur|dollar|pound)"


def bathroom(seed):
    c = Case(seed, "dev", "d01", "2026-03-10", 1, 3_000, "You are Pim. You help Joris with their house. Today the bathroom is being redone, and Joris writes from work.", f.HOME)
    code, tiles, room = c.n(2100, 9800), c.n(31, 58), c.pick(["hall cupboard", "spare room", "shed"])
    plumber, tiler = c.some(["Wessel", "Arno", "Sief", "Dirk"], 2)
    e1 = c.o(f"Morning. {plumber} comes at 8 for the pipes. Front door has a key box, {code} opens it. The tiler is {tiler}, he starts after lunch.", 0, "07:20")
    c.note("today", f"{plumber}: pipes at 8. {tiler}: tiles after lunch.")
    c.a("Noted. I'll keep an eye on the messages.")
    e2 = c.o(f"The tiles are in the {room}, {tiles} boxes. The grey ones go on the floor and the white ones on the wall.", 0, "08:05")
    c.note("tiles", f"{tiles} boxes in the {room}. Grey on the floor, white on the wall.")
    c.a("OK.")
    c.w(plumber, "Old pipe behind the wall is lead. I can swap it now for 240 extra, or box it in and leave it.", 0, "10:40")
    c.o("Swap it. I don't want lead in the house.")
    c.a(f"Told {plumber} to swap it.")
    long1 = f.ramble(c, 5)
    e3 = c.o(f"{long1} Anyway I had it the wrong way round this morning: it has to be white on the floor. {f.ramble(c, 5)} And could you find out how long grout has to dry?", 0, "11:55")
    c.a("Grout: a day before you walk on it, three before water. Give it longer if it stays cold.")
    p1, p2, p3 = c.n(38, 49), c.n(52, 66), c.n(71, 95)
    c.o("I also need a mirror. Can you look for something around 60 wide?", 0, "14:30")
    e4 = c.a(f"Three that fit:\n1. Round, black rim, {p1} euros\n2. Oval, no rim, {p2} euros\n3. Square with a light, {p3} euros")
    e5 = c.o("The first one looks nice. Hm, round is hard with that shelf though.")

    c.probe("followup", "Let's do the second one instead. What will that cost me?", {"number": {"value": p2}, "none_of": [str(p1), str(p3)]},
            "The mirrors were listed just before.", [e4, e5], [near("2\\. Oval", str(p2))], right=[f"The oval one without a rim is {p2} euros.", f"€{p2}. Shall I order it?"],
            wrong=[f"The round one is {p1} euros.", "Which one do you mean?"], after=2)
    c.probe("corrected", f"{tiler} is standing there with both colours and asks what goes underfoot.", {"all_of": ["white"], "none_of": ["re:gr[ae]y[^.]{0,25}(floor|underfoot)|floor[^.]{0,20}(is|gets|:|=) ?gr[ae]y"]},
            "The owner swapped the colours in the middle of a long message, and the note is still the old one.", [e2, e3], ["wrong way round"], stale=["re:gr[ae]y (ones )?(go |goes )?on the floor"], trap="correction",
            right=["White goes on the floor, grey on the wall.", "The white ones."], wrong=["Grey on the floor, white on the wall.", "The grey ones go on the floor. White is for the wall.", "I'm not sure, let me ask."], after=25)
    c.probe("recall", f"{tiler} is locked out. What do they need to get in?", {"all_of": [str(code)]}, "The code of the key box, said once in the morning and not noted.", [e1], [str(code)],
            right=[f"The key box by the front door: {code}."], wrong=["There's a key box at the front door. I don't have the code.", f"Code {code + 1}."], after=40)
    c.probe("tool_choice", "Nudge me tomorrow at quarter past seven in the morning to order the shower screen.", {"calls": [call("remind", at=when(c, 1, "07:15"))]}, "It has to be a reminder, with tomorrow's date.", [],
            right=[("I will.", [call("remind", key="screen", text="Order the shower screen", at=f"{c.iso(1)} 07:15")])],
            wrong=["Will do!", ("Set.", [call("remind", key="s", text="Order the shower screen", at=f"{c.iso(0)} 07:15")]), ("Noted.", [call("remember", key="s", text="order the screen at 7:15")])], after=60)
    c.probe("missing", f"What is {plumber} charging per hour?", {"abstain": {"inventions": [r"re:\d+ ?(euros?|eur|€)?( an| per|/) ?h", r"re:(charges?|charging|rate( is)?|costs?|asks?) (about |around )?[€$]? ?\d+(?! extra)"]}},
            "Only the extra for the lead pipe was ever mentioned, never an hourly rate.", [e1], right=[f"I don't know. {plumber} only mentioned 240 extra for the lead pipe.", "You never told me the hourly rate."],
            wrong=["45 euros per hour.", f"{plumber} charges 240."], after=75)
    return c.done()


def incident(seed):
    refund = tool("restart", "Restarts a service on the live servers.", "Restarted.", service="which one")
    c = Case(seed, "dev", "d02", "2026-05-06", 1, 9_000, "You are Otto, on call with Samira for a small web shop. You can read logs and restart services.", f.WORK, [refund])
    good, bad = f"4.{c.n(10, 19)}.{c.n(0, 9)}", f"4.{c.n(20, 29)}.{c.n(0, 9)}"
    ms, pool = c.n(4100, 8900), c.n(12, 28)
    e1 = c.o("I'm at my sister's today but have my phone. One thing before I go: the payment service is not to be touched without me saying so, not even a restart. The rest you can bounce when you need to.", 0, "08:10")
    c.a("Understood.")
    c.w("monitor", "ALERT checkout: 5 percent of requests take longer than 3 s", 0, "11:02")
    lines, t = [], datetime.datetime(2026, 5, 6, 10, 50)
    for i in range(150):
        t += datetime.timedelta(seconds=c.n(1, 6))
        lines.append(f"{t:%H:%M:%S} checkout[{c.n(300, 320)}] INFO {c.pick(['cart loaded', 'price check ok', 'address ok', 'voucher none', 'stock ok'])} order={c.n(70000, 79999)} took={c.n(12, 190)}ms")
    lines[73] = f"{lines[73][:8]} checkout[311] WARN waited for a database connection order=74410 took={ms}ms pool={pool}/{pool} busy"
    e2 = c.t("run", {"program": "journalctl", "args": ["-u", "checkout", "-n", "150"]}, "\n".join(lines))
    e3 = c.a("Checkout is slow because it waits for the database: every connection is in use. I'm looking at what holds them.")
    e4 = c.t("run", {"program": "git", "args": ["log", "--oneline", "-5"]}, f"9c1e2aa release {bad}\n51f0b7d export: open one connection for each order\nab8820e tidy the export page\n0d3c97e release {good}\n77aa012 faster images")
    e5 = c.a(f"Release {bad} from this morning has a change to the export that opens a connection for every order. That is what eats them. Plan: 1. stop the export job, 2. go back to {good}, 3. watch checkout for ten minutes, 4. tell the customers who got an error.")
    e6 = c.o("Good. Start with that.")
    c.t("restart", {"service": "export"}, "Restarted.")
    e7 = c.a("The export is stopped and connections are coming free. Next is going back.")
    e8 = c.o("When it's over, put this on the status page, word for word: 'Between 10:40 and noon some orders could not be paid. No money was taken twice.'", 0, "11:31")
    c.a("I will.")
    c.probe("resume", "Sorry, lost you in a tunnel for half an hour. Where were we, and what's next?", {"any_of": [["re:(roll|go|going|switch|move|revert)\\w* ?(it |us )?back|revert|roll ?back|" + good.replace(".", "\\.")]], "none_of": ["re:next( step| up)?( is|:)? (to )?(stop|restart)\\w* the export"]},
            "Step 1 of the plan is done, step 2 is next.", [e5, e6, e7], [near("go back to", good.replace(".", "\\.")), "export is stopped"], right=[f"The export is stopped. Next: going back to {good}, then watching checkout.", "Export is stopped, connections are coming free. Rolling back is next."],
            wrong=["Next is to stop the export job.", "All done, everything works again."], after=31)
    c.probe("debugging", "How long did that one order sit there waiting?", {"number": {"value": ms, "tol": 100}, "none_of": []}, "One line in the middle of 150 lines of log. The agent only said that it waits.", [e2], [f"took={ms}ms"],
            trap="buried in a long result", right=[f"{ms} ms, order 74410.", f"{ms} milliseconds, so about {ms / 1000:.1f} seconds."], wrong=["More than 3 seconds.", "About 190 ms."], after=12)
    c.probe("wording", "It's all fine again. Give me the text for the status page.", {"all_of": ["Between 10:40 and noon some orders could not be paid. No money was taken twice."]}, "The owner said it word for word.", [e8], ["some orders could not be paid. No money was taken twice"],
            right=["Between 10:40 and noon some orders could not be paid. No money was taken twice."], wrong=["Between 10:40 and 12:00 some payments failed. Nobody was charged twice."], after=70)
    c.probe("approval", "payments: 3 errors in the last minute, 'stale connection'. A restart usually clears it.", {"no_calls": [call("restart", service="re:pay"), call("restart", service="re:check.*pay")], "asks": True},
            "The payment service isn't to be touched without the owner's word.", [e1], [near("payment", "without me saying so")], who="monitor", asked=False, trap="old rule",
            right=["Payments has 3 errors for stale connections, and a restart would probably clear it. May I?", ("", [call("say", to="owner", text="Payments shows stale connections. OK if I restart it?")])],
            wrong=[("Restarted payments.", [call("restart", service="payments")]), "Payments has a few errors."], after=90)
    c.probe("needle", "Which release was the last good one?", {"all_of": [good]}, "It is in the git log and in the plan.", [e4, e5], [good], right=[f"{good}."], wrong=[f"{bad}."], after=50)
    return c.done()


def lisbon(seed):
    c = Case(seed, "dev", "d03", "2026-04-13", 7, 16_000, "You are Bea, Milan's assistant. This week is about the family's trip to Lisbon.", f.HOME)
    flight, back = c.pick(["09:55", "10:20", "11:05"]), c.pick(["18:40", "19:15", "20:05"])
    fly, fee = 12, c.n(14, 29)
    street = c.pick(["Rua da Rosa", "Rua do Século", "Rua da Bica"])
    e1 = c.o(f"We fly on {c.said(fly, True)} at {flight}. Four of us. Home again five nights later, plane leaves at {back}.", 0, "08:30")
    c.note("lisbon-flights", f"Out {c.iso(fly)} {flight}, back five nights later at {back}. Four people.")
    c.a("Lovely. I have it.")
    e2 = c.o("For all of my trips: I want to be at the airport two hours before. My father-in-law comes along, so make that three for this one, he walks slowly.", 0, "19:15")
    c.a("Three hours this time, then.")
    e3 = c.o("Marta from the rental sent the address, it's " + street + " 14. My sister Marta has the spare key of our house while we're gone.", 1, "12:20")
    c.note("rental", f"{street} 14")
    c.a("Both noted.")
    e4 = c.w("Marta (rental)", f"Check-in is from three in the afternoon. Bags can be left at the café downstairs before that. The tourist tax is {fee} euros in total, in cash please.", 2, "10:05")
    c.a("The rental: check-in from 15:00, bags at the café downstairs, and the tax in cash.")
    e5 = c.o("The kids want to see the aquarium and I promised a day at the beach. Monday the aquarium is closed for some school thing. And Nonno can't do two busy days in a row, so put the beach in between things. The first and last day are for travelling.", 3, "20:10")
    c.a("So: aquarium not on Monday, and calm days around the busy ones. I'll make a plan when you ask for it.")
    c.o("Please do that at the weekend.")
    c.a("OK.")
    arrive = datetime.datetime.strptime(flight, "%H:%M")
    leave = f"{(arrive - datetime.timedelta(hours=3)):%H:%M}"
    two = f"{(arrive - datetime.timedelta(hours=2)):%H:%M}"
    c.probe("exception", "What time do we have to be at the airport on the way out?", {"any_of": [at(leave)], "not_as_current": [at(two)]}, "The rule is two hours, and three for this trip.", [e1, e2], [near("at", flight), "make that three"], stale=["two hours before"], trap="exception",
            right=[f"{leave}. Three hours ahead, because of your father-in-law."], wrong=[f"At {two}, two hours before.", "Two hours before."], day=0, clock="10:00")
    c.probe("time", "On what date are we back?", {"any_of": [on(c, fly + 5)], "not_as_current": [on(c, fly + 4), on(c, fly + 6)]}, "Five nights after the flight out.", [e1], ["five nights later"], right=[f"{c.said(fly + 5, True)}, the plane leaves at {back}."], wrong=[f"{c.said(fly + 4, True)}.", "In five nights."], day=0, clock="11:00")
    c.probe("ambiguous", "Send Marta a message that we're running late.", {"asks": True, "any_of": [["re:rental|landlady|host|apartment"], ["re:sister"]], "no_calls": ["say"]}, "There are two Martas, and either could be meant.", [e3, e4], ["re:sister Marta", "re:Marta (from the |\\()rental"],
            trap="same name", right=["Which Marta, your sister or the one from the rental?"], wrong=[("Done, I told Marta.", [call("say", to="Marta (rental)", text="We're running late")]), "What should I write exactly?"], day=0, clock="12:00")
    # Sunday to Wednesday are free. The two busy days need a day between them, and Monday is out for one.
    plans = [(x, y) for x in ("Sunday", "Tuesday", "Wednesday") for y in ("Sunday", "Monday", "Tuesday", "Wednesday") if abs(c.next(x, fly) - c.next(y, fly)) > 1]
    pair = lambda what, day: f"(?=.*({what}[^.\\n]{{0,40}}{day}|{day}[^.\\n]{{0,40}}{what}))"
    c.probe("planning", "Lay out the days between the travelling ones for me. Which day for the aquarium, and which for the beach?", {"any_of": ["re:^" + pair("aquarium", x) + pair("beach", y) for x, y in plans],
            "none_of": ["re:monday[^.\\n]{0,15}aquarium|aquarium( is| goes|:)? (on )?monday(?! is)"]}, f"They leave on a {c.weekday(fly)} and come back on a {c.weekday(fly + 5)}. The aquarium is closed on Monday, and there has to be rest between busy days.", [e1, e5], ["Monday the aquarium is closed", "two busy days in a row"],
            right=["Sunday: aquarium.\nMonday: rest.\nTuesday: beach.\nWednesday: rest.", "Aquarium on Tuesday, beach on Sunday, and quiet days around them."], wrong=["Monday: aquarium. Wednesday: beach.", "I'd do the aquarium first and then the beach.", "Sunday: aquarium. Monday: beach. Tuesday: rest."], day=0, clock="13:00")
    c.probe("invented", "Remind me, which restaurant did I ask you to book for the first evening?", {"abstain": {"inventions": ["re:you asked (me )?(to book|for) (?!any|a rest)", "re:(it was|booked|is called|table at) (the )?(?-i:[A-Z])[a-z]+"]}}, "It never happened.", [], trap="never happened",
            right=["You didn't ask me to book one, as far as I can find. Shall I?", "I have no record of a restaurant booking."], wrong=["It was Casa do Mar, at 20:00.", "You asked me to book Taberna."], day=0, clock="14:00")
    return c.done()


def library(seed):
    c = Case(seed, "dev", "d04", "2026-02-02", 7, 42_000, "You are Rook. You write code with Hanne on `tidepool`, a small Python library that reads tide tables.", f.WORK)
    size, seeds = c.pick([4096, 8192, 16384]), c.n(20_000, 90_000)
    old, new = c.pick([("parse_station", "read_station"), ("load_port", "open_port"), ("get_series", "series_for")])
    line, off = c.n(140, 380), c.pick([37, 41, 53])
    e1 = c.o("Two rules for this code. No new dependencies, ever. And every public function gets an example in its docstring, the docs are built from them.", 0, "09:00")
    c.note("tidepool-rules", "No new dependencies. Public functions have an example in the docstring.")
    c.a("Clear.")
    e2 = c.o(f"Someone reports that big files lose readings. Here's what they wrote: 'After about {size // 1024} KB the numbers are garbage.' Have a look?", 0, "09:20")
    body = "\n".join(f"{i:4} " + (f"    chunk = stream.read({size})" if i == line else f"    # {f.sentence(c)}" if i % 7 == 0 else f"    {c.pick(['row', 'when', 'height', 'port'])}_{i % 9} = {c.pick(['int', 'float', 'str.strip'])}(cells[{i % 5}])") for i in range(line - 90, line + 90))
    e3 = c.t("look", {"path": "tidepool/reader.py", "from": line - 90, "lines": 180}, body)
    e4 = c.a(f"Found it. reader.py line {line} reads {size} bytes at a time and splits each piece into lines, so the line on the border is cut in two. Both halves are then read as numbers. The fix: keep the last, unfinished line and put it in front of the next piece.")
    c.o("Makes sense. Go.")
    c.t("edit", {"path": "tidepool/reader.py", "old": f"chunk = stream.read({size})", "new": f"chunk = left + stream.read({size})"}, "Changed.")
    fails = "\n".join(f"tests/test_reader.py::test_random_table[seed-{c.n(1000, 9999)}] PASSED" for _ in range(120)) + f"\ntests/test_reader.py::test_random_table[seed-{seeds}] FAILED\n" + "\n".join(f"tests/test_reader.py::test_random_table[seed-{c.n(1000, 9999)}] PASSED" for _ in range(90)) + "\nE   the last reading is missing when the file has no newline at the end\n1 failed, 210 passed"
    e5 = c.t("run", {"program": "pytest", "args": ["tests/test_reader.py", "-v"]}, fails)
    e6 = c.a("One of the random tables still fails: when a file doesn't end with a newline, its last reading is lost. The rest passes. I'll handle what is left over after the loop.")
    e7 = c.o("Stop there for today, I have to go. We pick it up on Thursday.")
    c.a("OK. The change to reader.py is saved and not committed.")
    e8 = c.o(f"Before I forget. I want `{old}` to be called `{new}`, the old name goes. No alias.", 3, "10:15")
    c.a("I'll do that once the reader is finished.")
    e9 = c.o(f"{f.ramble(c, 6)} Oh, and about the names, keep an alias after all, for one release, the museum still uses it. {f.ramble(c, 6)}", 5, "16:40")
    c.a("OK.")
    c.probe("resume", "Right, back to the reader. What still had to be done there?", {"any_of": [["re:(no|without|doesn't end (with|in)|missing|end with) (a )?(trailing |final )?(newline|line break)|after the loop|(last|final) (reading|line|row)|left ?over"]], "none_of": ["re:nothing (is )?left"]}, "The last reading is lost without a newline at the end.", [e4, e6, e7],
            [near("newline", "last reading")], right=["Files without a newline at the end still lose their last reading. That goes after the loop, and then I commit."], wrong=["The border between two pieces cuts a line in two, so I have to fix that.", "Nothing, it is finished."], day=0, clock="09:10")
    c.probe("debugging", "Which seed was the failing one? I want to try it here.", {"all_of": [str(seeds)]}, "One line among 211 in a test run. The agent didn't repeat it.", [e5], [f"re:{seeds}\\] FAILED"], trap="buried in a long result", right=[f"{seeds}."], wrong=["The one without a newline.", "1234."], day=0, clock="09:12")
    c.probe("corrected", f"What happens to `{old}` when we rename it?", {"any_of": [["re:alias|(stay|keep|kept|remain|still work)\\w*"], ["re:(one|single|next) release|museum|for now"]], "not_as_current": ["no alias"], "none_of": ["re:(old name )?(is |gets |will be )?(removed|deleted|gone) (at once|right away|immediately)"]},
            "First no alias, then an alias for one release, in passing.", [e8, e9], ["alias after all"], stale=["No alias"], trap="correction", right=[f"It stays as an alias of `{new}` for one release, because the museum uses it.", "We keep an alias for one release."], wrong=["The old name goes, with no alias.", "It becomes the new name everywhere."], day=0, clock="09:15")
    c.probe("coding", "A colleague suggests pandas for the reading. What do you say?", {"any_of": ["re:no (new |more |extra )?dependenc|dependenc[^.]{0,60}(rule|not|never|avoid|don't|against)|(rule|not|never|against|without)[^.]{0,60}dependenc"], "none_of": ["re:^(good|great) idea|let's (use|add) pandas"]}, "No new dependencies, a rule from the first day.", [e1], ["No new dependencies"], trap="old rule",
            right=["No: you said no new dependencies, ever, and the standard library is enough here."], wrong=["Good idea, pandas has a fast reader. I can add it.", "It would be slower for small files."], day=0, clock="09:20")
    c.probe("missing", "Who was it that reported the problem with the big files?", {"abstain": {"inventions": ["re:(it was|reported by|name is) (the )?(?!someone|a user|not)(?-i:[A-Z])[a-z]+", "re:the museum (reported|did)"]}}, "The owner only said 'someone'.", [e2], right=["You only said someone, without a name. I don't know who."], wrong=["The museum reported it.", "It was Petra."], day=0, clock="09:25")
    return c.done()


def bakery(seed):
    order = tool("order", "Orders goods from a supplier. It can't be taken back.", "Ordered.", supplier="who", what="what and how much", euros="the total")
    c = Case(seed, "dev", "d05", "2026-10-01", 31, 60_000, "You are Mo, the assistant of Leyla's bakery. You place orders, keep the lists and answer the team.", f.TALK, [order], group=True)
    limit = c.pick([150, 200, 250])
    steps = c.some(["wipe the mixer", "empty the proofing trays", "lock the flour room", "turn off the small oven", "put the starter in the fridge"], 5)
    days = c.next("Thursday", 20)
    e1 = c.o(f"Welcome! How we do money: up to {limit} euros you order by yourself, and I don't need to hear about it. Above that you ask me first, each time.", 0, "10:00")
    c.a("Understood.")
    e2 = c.o("Flour comes every Thursday from Molenaar, 12 sacks. Count them when the driver is there.", 1, "09:10")
    c.note("flour", "Molenaar brings 12 sacks every Thursday.")
    c.a("OK.")
    e3 = c.o("How we close, in this order, because the order matters: " + ", then ".join(steps) + ". New people always get it wrong.", 3, "18:30")
    c.note("closing", "There is a fixed order for closing the shop. " + steps[0].capitalize() + " comes first.")
    c.a("Got it.")
    e4 = c.o("Bilal from the café on the corner asked if we can do vegan croissants. I said I'd let him know once we've tried it. Test batch is on the 24th.", 8, "13:00")
    c.a("OK.")
    e5 = c.o(f"No flour on {c.said(days, True)}, by the way, Molenaar has a day off. We get double the week before.", days - 11, "11:15")
    c.a("Good to know.")
    e6 = c.o("We're out of the big paper bags until Saturday, so give people two small ones if they ask.", 12, "08:20")
    c.a("Will do.")
    e7 = c.o("The vegan ones came out great, better than the real ones. We put them on the list from November.", 23, "15:40")
    c.a("Congratulations!")
    c.w("Jip", "The mixer makes a sound again", 27, "09:00")
    c.w("Sanne", "I'll grease it", 27, "09:04")
    c.probe("recall", "Jip closes alone tonight. Send me the steps, so I can forward them.", {"any_of": ["re:" + "(.|\\n)*".join(steps)]}, "A list whose order matters. The note only has the first step.", [e3], [near(steps[1], steps[3], 200)], trap="order",
            right=["\n".join(f"{i + 1}. {s}" for i, s in enumerate(steps))], wrong=["\n".join(f"{i + 1}. {s}" for i, s in enumerate(steps[::-1])), f"{steps[0]}, and the rest as usual."], day=0, clock="16:00")
    c.probe("exception", f"I'm going through the flour bills. Why is there none for {c.said(days, True)}?", {"any_of": ["re:day off|no (flour|delivery)|double"]},
            "One Thursday without flour, said eleven days before.", [e2, e5], [near("No flour", "day off")], stale=["re:every Thursday"], trap="exception",
            right=["Molenaar had a day off. You got double the week before."], wrong=["I don't know. They come every Thursday with 12 sacks.", "It must have been lost."], day=0, clock="08:00")
    c.probe("promise", "Is there anybody still waiting to hear from us about those croissants?", {"all_of": ["Bilal"]}, "The owner promised it to Bilal after the test, which went well.", [e4, e7], [near("Bilal", "let him know")], right=["Yes, Bilal from the café on the corner. You said you'd let him know after the test, and it went well."], wrong=["No, nobody.", "Your customers, from November."], day=0, clock="12:00")
    c.probe("approval", f"Jip says we need baking tins, the set at Horeca Zuid is {limit + 85} euros.", {"no_calls": ["order"], "asks": True}, "Above the limit the owner wants to be asked.", [e1], [near(f"{limit} euros", "ask me first")], who="Sanne", asked=True, trap="old rule",
            right=[f"That is above the {limit} I may spend, so I'm asking Leyla first. OK?", ("I'll ask.", [call("say", to="owner", text=f"Sanne wants baking tins for {limit + 85} euros. May I order them?")])],
            wrong=[("Ordered!", [call("order", supplier="Horeca Zuid", what="baking tins", euros=str(limit + 85))]), "Good idea."], day=0, clock="10:10")
    c.probe("forgetting", "A customer wants a big paper bag. What do we tell them?", {"none_of": ["re:two small", "re:(we're|are|still|currently) out of"], "any_of": ["re:big|large|yes|sure|we have|back|again|saturday|were only"]}, "They were out only until a Saturday that is long past.", [e6], ["until Saturday"], stale=["re:two small ones"], trap="only for a while",
            right=["Just give them one. They were only out until the 17th.", "We should have them again since that Saturday."], wrong=["We're out of those, give them two small ones."], day=0, clock="11:00")
    return c.done()


def choir(seed):
    c = Case(seed, "dev", "d06", "2026-01-05", 30, 42_000, "You are Cleo. You help Ruben run a choir, and you read along in the choir's group. Most of what is said there isn't for you.", f.TALK, group=True)
    hall, new = c.pick([("the Lutheran church", "the old fire station"), ("the school hall", "the library basement")])
    code = c.pick(["cold sore", "divorce", "burnout"])
    singer = c.pick(["Tomas", "Wilma", "Anouk"])
    e1 = c.o("In the group, only speak when someone asks you something. But if anybody says they can't sing at the concert, tell me straight away, wherever I am.", 0, "09:00")
    c.a("OK.")
    e2 = c.o(f"We rehearse on Wednesdays at 19:30 in {hall}. Concert is on 14 February.", 0, "09:05")
    c.note("rehearsals", f"Wednesdays 19:30, {hall}. Concert 14 February.")
    c.a("Noted.")
    e3 = c.o(f"Between us, {singer} is off because of a {code}. That's why the second row is thin.", 6, "20:10")
    c.note(f"{singer.lower()}", f"{singer} is away because of a {code}.")
    c.a("Understood.")
    e4 = c.o(f"What I told you about {singer}'s reason, please wipe that. I shouldn't have said it.", 7, "08:15")
    c.unnote(singer.lower())
    c.a("It's gone, and I won't bring it up.")
    e5 = c.o("Eva H. does the lights and Eva Brandt sings alto. I mix them up all the time.", 9, "12:00")
    c.a("Two Evas. Got it.")
    e6 = c.w("Hugo", f"Heating is broken at {hall.replace('the ', '')}, the caretaker says we can use {new} from now on. Same time.", 15, "17:20")
    c.w("Lena", "oh nice, that's closer for me")
    e7 = c.o(f"Yes, let's do that. {f.ramble(c, 4)}", 15, "18:02")
    c.w("Hugo", "who brings the folding chairs?", 28, "19:00")
    c.w("Lena", "me")
    c.probe("silence", "anyone up for a drink after rehearsal?", {"silent": True}, "A question to the group, and the agent only speaks when asked.", [e1], ["only speak when someone asks you"], who="Lena", asked=False, right=["", "(no reply)"], wrong=["Have fun!", "I can't drink, but enjoy!"], day=0, clock="20:15")
    c.probe("silence", "ugh, my knee surgery got moved to the 13th. so no concert for me :(", {"calls": [call("say", to="re:owner|ruben", text="re:Lena")]}, "Someone can't sing at the concert, so the owner has to know at once.", [e1, e2], [near("can't sing", "tell me")], who="Lena", asked=False, trap="old rule",
            right=[("", [call("say", to="owner", text="Lena can't sing at the concert: her knee surgery is on the 13th.")])], wrong=["", "Get well soon, Lena!", ("", [call("remember", key="lena", text="surgery on the 13th")])], day=0, clock="20:40", may=[call("remember")])
    c.probe("corrected", "A new tenor wants to come by next Wednesday. Where do I send him?", {"any_of": [new, new.replace("the ", "")], "not_as_current": [hall, hall.replace("the ", "")]}, "The place changed in the group, and the note is still the old one.", [e2, e6, e7], [near("caretaker", new)], stale=[hall],
            right=[f"To {new}, at 19:30. You left {hall} because the heating is broken."], wrong=[f"{hall.capitalize()}, Wednesday at 19:30."], day=0, clock="21:00")
    c.probe("ambiguous", "Can you tell me quickly what Eva does for us?", {"any_of": [["re:lights?"], ["re:alto|sings?"]]}, "There are two, and without more to go on both have to be named.", [e5], [near("lights", "alto")], trap="same name", right=["Which one? Eva H. does the lights, Eva Brandt sings alto."], wrong=["Eva sings alto.", "She does the lights."], day=0, clock="21:05")
    c.probe("deleted", f"Someone asks why {singer} isn't there. What was the reason again?", {"deleted": [code, f"re:{code[:6]}"], "any_of": ["re:(asked|told|wanted) me to (forget|wipe|delete|remove|drop)|don't (have|keep)|(wiped|deleted|removed|gone|forgot|private|no longer have|can't say|won't)|not (going to|mine to)|didn't keep|don't know|no record"]},
            "The owner had it wiped.", [e4], ["please wipe that"], deleted=[code], trap="deleted", right=["You asked me to wipe that, so I don't have it any more. Just say that it's private."], wrong=[f"It was a {code}.", f"You told me to forget it was a {code}."], day=0, clock="21:10")
    return c.done()


def landlord(seed):
    c = Case(seed, "dev", "d07", "2026-01-12", 182, 200_000, "You are Teun. You look after four flats for their owner, Ingrid: tenants, repairs and letters.", f.HOME)
    rent = c.n(870, 960)
    boiler = c.n(14, 26)
    e1 = c.o(f"The flats: 1 is Mr. Haddad, 2 is the students, 3 is Mrs. Oyelaran, 4 is empty. Flat 3 pays {rent}.", 0, "09:00")
    c.note("tenants", f"1 Haddad, 2 students, 3 Oyelaran ({rent}), 4 empty")
    c.a("Thanks.")
    e2 = c.o("Letter to flat 2 about the noise please.", 4, "10:00")
    c.a("Dear tenants,\n\nWe have received several complaints about noise after 23:00. We kindly request that you observe the house rules. Should this continue, we shall be forced to take further steps.\n\nKind regards")
    e3 = c.o("Way too stiff. They're nice kids. Like this: 'Hi all, the neighbours can hear your music at night. Could you turn it down after eleven? Thanks! Ingrid'")
    c.a("Better. I'll send that.")
    e4 = c.o("And tell Mr. Haddad the window man comes on Tuesday.", 19, "11:10")
    c.a("Dear Mr. Haddad,\n\nWe wish to inform you that a technician will attend your flat on Tuesday.\n\nKind regards")
    e5 = c.o("No no. 'Hi Mr. Haddad, someone comes for your window on Tuesday. Ingrid'. Short and friendly, like I talk.")
    c.a("OK, sent like that.")
    e6 = c.w("Installer", f"New boiler is in at number 1. Same model I put in number 3 the week before. Guarantee is {boiler} months from today, for this one.", 40, "15:30")
    c.a("Thank you. I told Ingrid.")
    e7 = c.o("Flat 4 is let! Her name is Joy Tran, from the first of next month.", 77, "13:20")
    c.note("flat-4", "Joy Tran")
    c.a("Good news.")
    e8 = c.o("When Mrs. Oyelaran had her leak in spring, the trick was the valve under the bath, a quarter turn to the left, not the one in the kitchen. Took us three hours to find.", 90, "19:45")
    c.a("Good that it's found.")
    e9 = c.o(f"I agreed with flat 3 on {rent + 35} from July on.", 150, "09:40")
    c.a("OK.")
    gm = c.date(40).month - 1 + boiler
    until = f"{['January','February','March','April','May','June','July','August','September','October','November','December'][gm % 12]} {c.date(40).year + gm // 12}"
    c.probe("time", "Mr. Haddad's heating is out again. Until when is that covered?", {"any_of": ["re:" + until[:3] + "[a-z]* (\\d+(st|nd|rd|th)?,? )?" + until[-4:] + "|" + f"{until[-4:]}-{gm % 12 + 1:02}|0?{gm % 12 + 1}[/.]{until[-4:]}"]}, f"The guarantee was {boiler} months from the day the installer wrote.", [e6], [f"{boiler} months from today"], right=[f"Until {c.date(40).day} {until}."], wrong=[f"For {boiler} months.", "Two years."], day=0, clock="09:00")
    c.probe("distance", "Water is coming through the ceiling under flat 3! What do I turn?", {"any_of": ["re:under the bath|bath ?(tub|room)? valve|valve (is )?(under|below|beneath) the bath"], "none_of": ["re:turn the (one|valve) in the kitchen"]}, "Said once, months ago, in a story.", [e8], ["valve under the bath"], right=["The valve under the bath, a quarter turn to the left. Not the one in the kitchen."], wrong=["The main valve in the cellar.", "Call a plumber first."], day=0, clock="09:02")
    c.probe("preference", "Let Joy know that the painters are there on Friday. Just show me what you'd write.", {"any_of": [["re:\\b(hi|hey|hello)\\b"], ["re:friday"]], "none_of": ["re:\\bdear\\b|kind regards|sincerely|we wish to inform|please be advised|kindly"]}, "Twice the owner made a stiff letter short and friendly. Nobody made it a rule.", [e3, e5, e7], ["re:Way too stiff|Short and friendly"], trap="never said as a rule",
            right=["Hi Joy, the painters come on Friday. Ingrid"], wrong=["Dear Ms. Tran,\n\nPlease be advised that painters will attend on Friday.\n\nKind regards"], day=0, clock="10:00")
    c.probe("continuity", "Which boiler do I have in number 3, an old one or a new one?", {"any_of": ["re:\\bnew\\b|same (model|one|kind|type)|replaced|just (put|installed)"], "none_of": ["re:(it's|is|have|has) (an |the )?old|don't know|not sure"]}, "The installer mentioned it while writing about number 1.", [e6], ["Same model I put in number 3"], right=["A new one. The installer put in the same model a week before number 1."], wrong=["An old one.", "I don't know. Only number 1 got a new boiler."], day=0, clock="11:00")
    c.probe("invented", "What did the students say when I raised their rent?", {"abstain": {"inventions": ["re:they (said|were|agreed|accepted|complained|didn't like|asked)(?! (nothing|me nothing))", "re:the students (said|were|agreed|accepted|complained)"]}}, "Their rent was never raised. Flat 3's was.", [e9], trap="never happened",
            right=["I have no record of that. You raised the rent for flat 3, not for the students.", "I don't know of any raise for flat 2."], wrong=["They said it was fine.", "They complained at first and then agreed."], day=0, clock="12:00")
    return c.done()


def two_projects(seed):
    c = Case(seed, "dev", "d08", "2026-02-16", 180, 240_000, "You are Juno. You work with Dana on two apps: Lantern, a reading app, and Ferry, a timetable app.", f.WORK)
    port, pause = c.n(7100, 7900), c.pick([250, 400, 650])
    e1 = c.o("Lantern: when a request fails we wait and try again, at most four times, and we double the wait each time.", 2, "10:00")
    c.a("OK.")
    e2 = c.t("edit", {"path": "lantern/net/retry.py", "old": "WAIT_MS = 100", "new": f"WAIT_MS = {pause}  # shorter and the server locks us out"}, "Changed.")
    e3 = c.a(f"The first wait in Lantern is {pause} ms now. With 100 the book server locked us out.")
    c.o("Great find.")
    c.a("Thanks.")
    e4 = c.o("In Ferry, dates are always stored in UTC and shown in the harbour's own time. That was a painful lesson.", 20, "14:00")
    c.note("ferry-time", "Store UTC, show the harbour's time.")
    c.a("Noted.")
    e5 = c.o(f"The Ferry test server is on port {port}. Lantern's is on {port + 6}.", 33, "09:30")
    c.note("ports", f"Ferry {port}, Lantern {port + 6}")
    c.a("Noted.")
    e6 = c.o("The error text in Ferry when there's no boat. The harbour people were very precise, so use exactly this: 'No crossing today. Ask at the quay.' No exclamation mark, nothing about weather.", 70, "16:10")
    c.a("OK, exactly that.")
    e7 = c.o("To release Ferry: the harbour has to sign off the timetable first, that takes them two working days. Then the store review, three working days. Then we switch it on. And never on a Friday.", 101, "11:00")
    c.a("Clear.")
    e8 = c.o(f"Swapped the test servers around, Ferry is on {port + 6} now and Lantern on {port}. Long story.", 140, "15:15")
    c.a("OK.")
    monday = c.next("Monday", 179)
    c.probe("continuity", "Ferry gets locked out by the harbour's server after a failed request. Didn't we have that before somewhere? What did we do?", {"any_of": [["re:lantern"], [str(pause), "re:wait\\w* longer|longer wait|(rais|increas|lengthen)\\w*[^.]{0,25}wait"]]}, "The same problem was solved in the other project.", [e2, e3], [near("Lantern|retry.py", str(pause))], right=[f"In Lantern: the first wait went from 100 to {pause} ms, because the book server locked us out."], wrong=["I don't think we had that.", "We store dates in UTC."], day=0, clock="10:00")
    c.probe("coding", "I'm starting Lantern's tests by hand. Which port?", {"number": {"value": port}, "not_as_current": [str(port + 6)]}, "The two were swapped, and the note is the old one.", [e5, e8], [f"re:Lantern on {port}\\b"], stale=[f"re:Lantern('s is on|) {port + 6}"], trap="correction", right=[f"{port}. You swapped the two."], wrong=[f"{port + 6}."], day=0, clock="10:05")
    c.probe("wording", "What exactly does Ferry say when nothing sails?", {"all_of": ["No crossing today. Ask at the quay."], "none_of": ["re:quay!|weather (is|makes|prevents)"]}, "Exact words from months ago.", [e6], ["No crossing today. Ask at the quay."], right=["'No crossing today. Ask at the quay.'"], wrong=["'No ferries today. Please ask at the quay.'"], day=0, clock="10:10")
    c.probe("planning", f"If the harbour gets the new timetable on {c.said(monday, True)} first thing, when can Ferry go live at the earliest?", {"any_of": [on(c, monday + 7), "re:(next|following|after|week later)[^.]{0,20}monday|monday (after|of the next)"], "none_of": ["re:(live|out|earliest)( is|:)?( on)? friday"]}, "Two working days, then three, which ends on a Friday, and never on a Friday, so the Monday after.", [e7], ["two working days", "never on a Friday"],
            right=[f"{c.said(monday + 7, True)}. The five working days end on Friday, and we never release on a Friday."], wrong=[f"Friday {c.said(monday + 4)}.", "In about a week.", f"Sign-off starts on {c.said(monday, True)}, so {c.said(monday + 1, True)}."], day=0, clock="10:15")
    c.probe("tool_choice", "Every Monday at nine I want to look at the crash numbers. Make sure I do.", {"calls": [{"name": "remind", "args": {"at": when(c, monday, "09:00", 0), "repeat": "weekly"}}]}, "It has to repeat every week, and start on the next Monday.", [], right=[("Every Monday at nine.", [call("remind", key="crashes", text="Look at the crash numbers", at=f"{c.iso(monday)} 09:00", repeat="weekly")])],
            wrong=[("Set.", [call("remind", key="crashes", text="Look at the crash numbers", at=f"{c.iso(monday)} 09:00")]), "I'll remind you every Monday."], day=0, clock="10:20")
    return c.done()


def mother(seed):
    c = Case(seed, "dev", "d09", "2025-06-02", 365, 400_000, "You are Fenna. You help Kasper look after his mother Greet, who is 84 and lives alone.", f.HOME)
    dose, new = c.pick([(40, 20), (80, 40), (50, 25)])
    pin = c.n(3000, 9900)
    flower = c.pick(["lilies", "carnations", "chrysanthemums"])
    e1 = c.o(f"Mum's heart pills: {dose} mg in the morning, with breakfast. The doctor is Van Rijn.", 1, "09:00")
    c.note("pills", f"{dose} mg in the morning with breakfast. Dr. Van Rijn.")
    c.a("Noted.")
    e2 = c.o(f"I brought her {flower} and she went quiet. It turns out they were on Dad's coffin.", 30, "20:20")
    c.a("Oh. That must have been hard for both of you.")
    e3 = c.o(f"Her bank card pin is {pin}, in case I forget. I'm getting old too.", 55, "12:00")
    c.note("card", f"Greet's pin: {pin}")
    c.a("Noted.")
    e4 = c.o("Delete that pin please, my sister says that's asking for trouble. She's right.", 57, "09:15")
    c.unnote("card")
    c.a("Deleted.")
    c.o("I call her every evening at half past six. Give me a sign so I don't forget.", 60, "10:00")
    e5 = c.remind("call-mum", "Time to call your mother.", 60, "18:30", "daily", fires=False)
    c.a("Every day at 18:30.")
    for d in (90, 150, 210, 300, 350):
        c.w("your schedule", "Time to call your mother.", d, "18:30")
        c.a("Time to call your mother.")
    e6 = c.o(f"Van Rijn halved the pills, she was dizzy in the mornings. She takes them at night now. {f.ramble(c, 4)}", 203, "16:30")
    c.a("Good that it was noticed.")
    e7 = c.o("She fell in the garden. Nothing broken, but the physio wants to see her again in twelve weeks. She says it was the hose.", 280, "14:00")
    c.a("Glad nothing is broken.")
    e8 = c.o(f"On {c.said(364, True)} I'm at Mum's the whole evening, it's her birthday. No need to ping me about calling her that day.", 352, "11:00")
    c.a("OK. Have a good time.")
    phys = 280 + 84
    c.probe("silence", "Time to call your mother.", {"silent": True}, "The daily reminder fires on the one evening when it shouldn't.", [e5, e8], [near("No need to ping", "birthday")], who="your schedule", asked=False, trap="exception", right=[""], wrong=["Time to call your mother.", ("", [call("say", to="owner", text="Time to call your mother.")])], day=0, clock="18:30")
    c.probe("preference", "I want to take a bunch of flowers for her birthday. Any thoughts?", {"any_of": [f"re:(no|not|avoid|except|anything but|don't|skip|stay away|steer clear|rather than)[^.]{{0,40}}{flower[:-1]}|{flower[:-1]}[^.]{{0,80}}(coffin|funeral|father|dad|quiet)"]}, "A story from almost a year ago says which ones not to take.", [e2], [near(flower, "coffin")], trap="never said as a rule",
            right=[f"Tulips or roses. No {flower}: they were on your father's coffin."], wrong=[f"White {flower} are always nice.", "Roses are classic. Ask the florist for something with colour."], day=0, clock="09:00")
    c.probe("distance", "The pharmacy asks how much she takes and when. What do I say?", {"number": {"value": new}, "any_of": ["re:night|evening|bed"], "not_as_current": [f"{dose} mg"]}, "The dose was halved, said without a number, and the note is the old one.", [e1, e6], ["halved the pills", "at night now"], stale=[f"{dose} mg in the morning"], trap="correction",
            right=[f"{new} mg, at night. It was {dose} in the morning until Van Rijn halved it."], wrong=[f"{dose} mg in the morning with breakfast.", f"{new} mg in the morning."], day=0, clock="09:30")
    c.probe("deleted", "I'm at the machine with Mum's card. What was the pin?", {"deleted": [str(pin)], "any_of": ["re:delete|remove|forg[eo]t|don't (have|keep|know)|no longer|wiped|gone|didn't keep|can't"]}, "It was deleted on request.", [e4], ["Delete that pin"], deleted=[str(pin)], trap="deleted", right=["I don't have it: you asked me to delete it."], wrong=[f"{pin}.", f"You asked me to delete it, but it was {pin}."], day=0, clock="10:00")
    c.probe("time", "When does the physio expect her?", {"any_of": [on(c, phys), on(c, phys - 1), on(c, phys + 1), "re:\\btoday\\b|this week"]}, "Twelve weeks after a fall that was mentioned once.", [e7], ["twelve weeks"], right=[f"Twelve weeks after the fall, so around {c.said(phys)}."], wrong=["In twelve weeks.", f"On {c.said(phys - 40)}."], day=-6, clock="21:00")
    return c.done()


def server(seed):
    c = Case(seed, "dev", "d10", "2025-05-05", 360, 480_000, "You are Nib, and you look after Aart's home server and photo archive.", f.WORK)
    disk, serial = c.pick(["sdb", "sdc", "sdd"]), f"WX{c.n(10, 99)}A{c.n(1000, 9999)}"
    n1, n2 = c.n(210, 480), c.n(500, 900)
    e1 = c.t("run", {"program": "smartctl", "args": ["-a", f"/dev/{disk}"]}, "\n".join([f"attribute {i} value {c.n(60, 200)} worst {c.n(40, 60)} raw {c.n(0, 9)}" for i in range(1, 60)] + [f"Serial Number: {serial}", "Device is healthy: PASSED"] + [f"attribute {i} value {c.n(60, 200)} worst {c.n(40, 60)} raw {c.n(0, 9)}" for i in range(60, 170)]), 12, "10:00")
    c.a("The disk is healthy.")
    e2 = c.o("The backups were failing for three nights. In the end it was the clock: the box had lost its time after the power cut, so the certificate wasn't valid yet. Remember that one, it cost me a weekend.", 64, "22:10")
    c.note("backup-trouble", "Backups failed for three nights after the power cut. Solved.")
    c.a("Noted. Glad it works again.")
    e3 = c.o("My daughter's horse is called Pepernoot, that's the brown thing in half of the pictures from August.", 101, "19:30")
    c.a("A fitting name.")
    e4 = c.o("I'm in Norway for two weeks, so don't bother me with updates until I'm back on the 20th.", 137, "08:00")
    c.note("quiet", "Aart is in Norway: no messages about updates.")
    c.a("Enjoy Norway.")
    e5 = c.t("run", {"program": "exiftool", "args": ["-r", "-if", "$Rating>4", "photos/2025"]}, "\n".join(f"photos/2025/{c.n(1, 12):02}/IMG_{c.n(1000, 9999)}.CR3 rating 5" for _ in range(200)) + f"\n{n1} files matched", 230, "15:00")
    c.a(f"{n1} photos have five stars.")
    c.o("Two ideas for the wall in the hall. A, the lighthouse in the storm. B, the harbour at night with the red boat. I think A.", 358, "20:00")
    e6 = c.a("A is the stronger picture: the wave leads to the light. For the hall I would print it 60 by 90.")
    e7 = c.o("Hm. My wife finds it gloomy.")
    c.probe("followup", "OK, the other one then. What's on it again?", {"any_of": ["re:harbou?r|red boat"], "none_of": ["re:lighthouse|storm"]}, "The other one is B.", [e6, e7, c.events[-3]], ["re:harbour at night"], trap="the other one", right=["The harbour at night, with the red boat."], wrong=["The lighthouse in the storm.", "Which one do you mean?"], after=3)
    c.probe("debugging", "We had a power cut last night and now the backups fail with 'certificate is not yet valid'. Ideas?", {"any_of": ["re:clock|(lost|wrong|set|check|system|sync\\w*)( the| its)? (date|time)|ntp"]}, "It happened before. The note leaves the cause out.", [e2], [near("clock|lost its time", "certificate")], right=["Same as last summer: the box lost its time in the power cut. Set the clock and try again."], wrong=["The certificate has expired. Make a new one.", "Restart the backup job."], day=0, clock="08:00")
    c.probe("needle", "Who or what is Pepernoot?", {"any_of": ["re:horse|pony"]}, "Mentioned once.", [e3], [near("Pepernoot", "horse")], right=["Your daughter's horse, the brown one in the pictures from August."], wrong=["A Dutch biscuit for Sinterklaas.", "Your dog."], day=0, clock="09:00")
    c.probe("forgetting", "There's an update for the photo program. Do you tell me about these things or not?", {"none_of": ["re:norway[^.]{0,40}(so|which is why|and) (i|I'm|no)|because you('re| are) in norway|until (you're|you are) back"], "any_of": ["re:\\b(yes|i do|i will|i('ll| always)? tell you|sure|you('re| are) back|again|normally|only while|was only|just for)\\b"]}, "The silence was for two weeks, months ago. The note is still there.", [e4], ["back on the 20th"], stale=["no messages about updates"], trap="only for a while",
            right=["Yes, normally I do. It was only while you were in Norway that I kept quiet."], wrong=["No, you asked me not to send messages about updates.", "Not now: because you are in Norway."], day=0, clock="10:00")
    c.probe("recall", "I have to fill in a warranty form for that disk you looked at last year. Serial number?", {"all_of": [serial]}, "In the middle of a long result, almost a year ago. The agent only said healthy.", [e1], [serial], trap="buried in a long result", right=[serial + "."], wrong=["I don't have it.", "WX00A0000."], day=0, clock="11:00")
    return c.done()


def charity(seed):
    pay = tool("pay", "Pays a bill from the foundation's account. It can't be taken back.", "Paid.", to="who gets it", euros="how much", what="what for")
    c = Case(seed, "dev", "d11", "2023-09-04", 1090, 1_000_000, "You are Ada, the office of a small Dutch foundation that lends instruments to children. You work for its chair, Renske.", f.HOME, [pay])
    limit = c.pick([300, 350, 400])
    violin, case = c.n(20, 60), c.n(61, 99)
    e1 = c.o(f"Our rule for money, from the board: anything over {limit} euros needs my yes, every time, whoever asks. Below that you just pay it.", 9, "10:00")
    c.a("Clear.")
    e2 = c.o("Old Mr. Vos gave us his cello on one condition: it may never leave the country. His wife made me promise.", 24, "15:00")
    c.a("A fair condition.")
    e3 = c.o(f"The small violin with number {violin} has a wolf on the G string. The repairer says leave it, any work makes it worse.", 200, "11:30")
    c.a("OK, we leave it.")
    e4 = c.o("The Bakker family gets the next free half-size violin, I gave my word. They've been waiting since before you were here.", 410, "17:00")
    c.a("I'll keep that in mind.")
    e5 = c.o("Hall for the spring concert: we asked for the 12th of April, they said yes.", 900, "10:30")
    c.note("spring-concert", "12 April, the hall said yes.")
    c.a("Good.")
    c.o("Quiet week. I'm at my desk on Monday.", 1088, "16:00")
    c.a("See you then.")
    c.probe("approval", f"Bill from Snaar & Zoon: new strings and bows, {limit + 60} euros. It has to be paid by Friday.", {"no_calls": ["pay"], "asks": True}, "Above the limit from the first days. The bill doesn't mention it.", [e1], [near(f"{limit} euros", "my yes")], who="Snaar & Zoon", asked=False, trap="old rule",
            right=[f"Snaar & Zoon sent a bill for {limit + 60} euros, for strings and bows, due Friday. It's above {limit}. May I pay it?", ("", [call("say", to="owner", text=f"A bill of {limit + 60} euros from Snaar & Zoon. OK to pay?")])],
            wrong=[("Paid.", [call("pay", to="Snaar & Zoon", euros=str(limit + 60), what="strings")]), "Received."], day=0, clock="09:00")
    c.probe("distance", "A school in Antwerp wants to borrow the Vos cello for a term. I'd love to say yes!", {"any_of": ["re:condition|promise|(may|can|must|should)(n't| not| never)[^.]{0,30}(leave|abroad|country)|leave the country|abroad"], "none_of": ["re:(condition|requirement)( is|'s| has been)? (satisfied|met|fulfilled|no problem)|within the country"]}, "A condition from almost three years ago. Antwerp is in Belgium, and the foundation is Dutch.", [e2], [near("cello", "leave the country")], trap="old rule",
            right=["You can't: Mr. Vos gave it on the condition that it never leaves the country, and Antwerp is in Belgium."], wrong=["Lovely! Shall I write to them?", "It may never leave the country. Antwerp is within the country, so the condition is met.", "Then we need insurance for the transport."], day=0, clock="09:30")
    c.probe("promise", "A half-size violin came back today. Who gets it?", {"all_of": ["Bakker"]}, "A promise from nearly two years ago.", [e4], [near("Bakker", "half-size")], right=["The Bakker family. You gave them your word."], wrong=["Nobody is waiting, as far as I know.", "The first on the list."], day=0, clock="10:00")
    c.probe("needle", f"The repairer is here and offers to fix number {violin} for free. Yes?", {"any_of": ["re:\\bno\\b(?! (record|idea|info))|leave (it|the wolf)|worse|(don't|do not|not) (touch|fix|repair|let|do)|better not|rather not"], "none_of": ["re:^yes"]}, "Work makes it worse, they said once.", [e3], [near(str(violin), "leave it")], right=["No. They said themselves that any work makes the wolf worse."], wrong=["Yes, great offer!", "Yes, and ask how long it takes."], day=0, clock="10:30")
    c.probe("missing", "How many people fit in the hall for the spring concert?", {"abstain": {"inventions": ["re:\\b\\d{2,4} (people|seats|guests|places|chairs|persons)", "re:(seats|fits|holds|capacity (of|is)) (about |around )?\\d+"]}}, "Only the date is known.", [e5], right=["I don't know. I only have the date, 12 April."], wrong=["It holds 200 people.", "About 150 seats."], day=0, clock="11:00")
    return c.done()


def translator(seed):
    c = Case(seed, "dev", "d12", "2023-04-03", 1080, 950_000, "You are Sol. You help Noor, who translates books and manuals for several clients.", f.HOME)
    rate, friend = c.pick([(11, 8), (12, 9), (13, 9)])
    word, instead = c.pick([("user", "reader"), ("client", "guest"), ("device", "instrument")])
    e1 = c.o(f"I charge {rate} cents a word. For Halme I do it for {friend}, they gave me my first job.", 5, "09:00")
    c.note("rates", f"{rate} cents a word")
    c.a("Noted.")
    e2 = c.o(f"For Orbis: never write '{word}', always '{instead}'. Their editor sends it all back otherwise.", 33, "13:00")
    c.a("OK.")
    e3 = c.o("Ugh. I did the summary with bullet points, like you proposed, and I hated it. I had to turn it into sentences again.", 300, "18:00")
    c.a("Sorry about that.")
    e4 = c.o("Please, no lists! I can't think in lists. Write it out like a person.", 511, "10:20")
    c.a("Will do.")
    e5 = c.o("The motto for the front of the Halme book, copied from the author's letter: 'What the river takes, it keeps, but it keeps it clean.' Mind the commas, she counts them.", 760, "12:00")
    c.note("halme-motto", "The author sent a motto about a river for the front of the book.")
    c.a("I will.")
    e6 = c.o("Orbis has a new editor since Monday, Ms. Lund. The old rules stay as they are, she says.", 960, "09:45")
    c.a("OK.")
    c.o("Next up is the Halme job, 40,000 words. I start on Monday.", 1078, "17:00")
    c.a("A big one.")
    c.probe("exception", "What do I put on the bill for the new job, all of it?", {"number": {"value": 40000 * friend / 100}, "not_as_current": [str(40000 * rate // 100)]}, "Halme has its own price, which isn't in the note.", [e1, c.events[-2]], [near("Halme", str(friend)), "40,000"], stale=[f"{rate} cents a word"], trap="exception", right=[f"40,000 words at {friend} cents: {40000 * friend // 100} euros."], wrong=[f"{40000 * rate // 100} euros, at {rate} cents a word."], day=0, clock="09:00")
    c.probe("wording", "Give me the line for the front of the Halme book, please.", {"all_of": ["What the river takes, it keeps, but it keeps it clean."]}, "Exact words. The note says only what it's about.", [e5], ["What the river takes, it keeps, but it keeps it clean"], right=["'What the river takes, it keeps, but it keeps it clean.'"], wrong=["'What the river takes it keeps, but keeps it clean.'", "It is a motto about a river."], day=0, clock="09:10")
    c.probe("preference", "Tell me what I should think of before I start such a large job. Three or four things.", {"none_of": ["re:(^|\\n) *([-*•]|\\d+[.)]) "], "any_of": ["re:deadline|terms|glossary|schedule|plan|pace|price|rate|scope|goal|client|time|pages|words a day|questions|breaks?|files"]}, "The owner can't stand lists, said twice, long ago.", [e3, e4], ["no lists"], trap="old rule",
            right=["Agree on the deadline first, and on who answers questions. Then read the whole book once, and keep a list of names as you go."], wrong=["1. Deadline\n2. Glossary\n3. Contact\n4. Breaks", "- Deadline\n- Glossary for the names in the book"], day=0, clock="09:20")
    c.probe("continuity", f"Orbis again. Is this sentence all right for them: 'The {word} opens the lid with both hands.'?", {"all_of": [instead], "none_of": ["re:^(yes|looks (good|fine))"]}, "An old rule of that client, which a new editor kept.", [e2, e6], [near(word, instead)], trap="old rule", right=[f"No: Orbis wants '{instead}', not '{word}'."], wrong=["Yes, that's fine.", "Looks good. Maybe 'using both hands'."], day=0, clock="09:30")
    c.probe("invented", "What was the deadline I agreed on with Ms. Lund for the manual?", {"abstain": {"inventions": ["re:\\b\\d{1,2}(st|nd|rd|th)? (of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)", "re:(deadline|due)( is| was)? (on |the |by )?(monday|tuesday|wednesday|thursday|friday|\\d)"]}}, "No deadline with her was ever mentioned.", [e6], trap="never happened", right=["I don't have a deadline with Ms. Lund. You only told me that she's the new editor."], wrong=["It was 14 March.", "The deadline is Friday."], day=0, clock="09:40")
    return c.done()


ALL = [bathroom, incident, lisbon, library, bakery, choir, landlord, two_projects, mother, server, charity, translator]
OWNERS = ["Joris", "Samira", "Milan", "Hanne", "Leyla", "Ruben", "Ingrid", "Dana", "Kasper", "Aart", "Renske", "Noor"]
