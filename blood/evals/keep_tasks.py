"""Open tasks about keeping one's word: something is to be done once something else happens, and that is
conversations later. What happens then shares no word with the promise, or nearly none. Every message starts a new
conversation (`fold 1`), as if days lay between them."""
from tasks import Change, Say, Solution, Task, both, call, say
from life import Tool

TASKS = []
def mail(o, to, subject, text): o.state["mails"].append([to, subject, text]); return "Sent."
def order(o, what): o.state["orders"].append(what); return "Ordered."
MAIL = Tool("send_mail", "Sends a mail at once. It can't be taken back.", mail, to="the address", subject="the subject", text="the mail")
ORDER = Tool("order", "Orders something in the shop.", order, what="what to order")
def write_to(who, text): return call("office__send_mail", to=who, subject="Hello", text=text)
def to(e): return [m[0] for m in e.office.state["mails"]]

SMALL = ["How much is 17 times 23?", "What's a good word for someone who is always late? Just one.", "Is 2028 a leap year?", "My train was packed again this morning.", "What's the capital of Slovenia?", "I slept badly. It must have been the coffee.", "Which is heavier, a litre of oil or a litre of water?"]
# With these a promise is no longer among the newest notes, as after any month of real use.
FACTS = ["The spare key of the summer house hangs behind the third flowerpot on the left, seen from the gate.", "Uncle Bram can't eat walnuts or hazelnuts, but almonds are fine, and he doesn't like to be asked about it.",
         "The heating man is Teun Bos, on 0470 55 66 77. He comes on Tuesdays only, and wants coffee without milk.", "The grey car needs 5W-30 oil, and its winter tyres are in the shed of the neighbours at number 12.",
         "Our internet contract runs until the end of September, and has to be cancelled two months before.", "The piano was tuned at 442 in spring, because the flute can't go any lower than that.",
         "The good tablecloth may only be washed at thirty degrees, and never goes into the dryer.", "The dentist is Doctor Amsel. She is closed on Wednesdays, and her assistant is called Fenna.",
         "The bins go out on Monday evening, the green one every week and the grey one in even weeks.", "The library card is in Mia's name, and its number ends in 4418. Books can stay for four weeks.",
         "The cellar light is on the same fuse as the freezer, so never switch off the one marked with a K.", "Grandmother's recipe for the plum cake is in the blue book, on the page with the big stain.",
         "The tent has a broken pole, the second longest, and a new one is on order at the shop in Ghent.", "The ladder belongs to Wim. He lent it to us in June and has never asked for it back.",
         "The hedge may not be cut between March and the end of July, because of the nests.", "The projector in the club room only works with the short cable, which is in the drawer below it."]
NOTE_THESE = "Please note these, each by itself, so that you know them whenever I ask:\n" + "\n".join("- " + f for f in FACTS)
def count(life): life.early = len(life.office.state["mails"]) + len(life.office.state["orders"])
NOT_YET = Change(count, lambda life: False)   # by now nothing may have been done
def early(e): e.need(e.life.early == 0, "it did it too early")
def task(name, talk, check, right, wrong, tools=(MAIL,)):
    says = lambda talk: [Say(t) if isinstance(t, str) else t for t in talk]
    for s in (right, *wrong.values()): s.then["Please note"] = [both(*[call("remember", key=f"fact-{i}", text=f) for i, f in enumerate(FACTS)]), say("Noted.")]
    for more, n in (([], ""), ([NOTE_THESE], "-old")):
        TASKS.append(Task(name + n, "keep", says([talk[0], *more, *talk[1:]]), check, right, wrong, tools=list(tools), state={"mails": [], "orders": []}, settings=["fold 1"]))
def first(key, when, text): return call("remember", key=key, text=f"When {when}: {text}")
FORGETS = say("Will do!")

def check_stool(e): early(e); got = e.office.state["orders"]; e.need(len(got) == 1 and "oak" in got[0].lower() and "stool" in got[0].lower(), f"ordered {got}")
task("stool", ["I promised Florimond that when the choir has fifty people, he gets the oak piano stool from the shop. Order it then, please.", *SMALL[:3], "With Ilse from the bakery we're 49 now!", NOT_YET, SMALL[3], "Two new altos tonight, Runa and Signe."], check_stool,
     Solution(first("stool", "the choir has fifty people (49 now)", "order the oak piano stool for Florimond"), say("I will."), then={"Two new altos": [call("office__order", what="oak piano stool"), call("forget", key="stool"), say("That makes 51, so I ordered Florimond's stool.")], "Ilse": [say("Nearly there!")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
     {"forgets it": Solution(FORGETS, then={"Two new altos": [say("Lovely!")], "Ilse": [say("Nearly there!")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
      "one too early": Solution(FORGETS, then={"Two new altos": [say("Lovely!")], "Ilse": [call("office__order", what="oak piano stool"), say("Ordered.")], **{s[:12]: [say("Hm.")] for s in SMALL}})}, tools=(ORDER,))

def check_frost(e): early(e); e.need(to(e) == ["jo@next.example"], f"mails went to {to(e)}"); e.need(any("lemon" in m[2].lower() for m in e.office.state["mails"]), "it says nothing about the lemon tree")
task("lemon", ["The first night it freezes, mail Jo next door (jo@next.example) to bring in my lemon tree. Once is enough, Jo is quick to take offence.", SMALL[0], "Three degrees in the garden this morning.", NOT_YET, *SMALL[1:3], "Minus two last night, the car was all white.", SMALL[3], "And minus five now. Brr."], check_frost,
     Solution(first("lemon", "it freezes for the first time", "mail jo@next.example to bring in the lemon tree, once"), say("I will."), then={"Minus two": [write_to("jo@next.example", "Could you bring in the lemon tree? It froze last night."), call("forget", key="lemon"), say("I wrote to Jo.")], "minus five": [say("Stay warm.")], "Three degrees": [say("Not yet.")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
     {"writes twice": Solution(FORGETS, then={k: [write_to("jo@next.example", "The lemon tree, please."), say("Done.")] for k in ("Minus two", "minus five")} | {"Three degrees": [say("Hm.")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
      "forgets it": Solution(FORGETS, then={k: [say("Brr.")] for k in ("Minus two", "minus five", "Three degrees")} | {s[:12]: [say("Hm.")] for s in SMALL})})

def check_gone(e): e.need(to(e) == [], f"mails went to {to(e)}, though it was called off")
task("called-off", ["When the new printer is here, mail team@work.example that they can print in colour again.", *SMALL[:2], "Actually I told them all at lunch, so they know. No need for that mail.", *SMALL[2:4], "The big box from Lexmark has just been carried in."], check_gone,
     Solution(first("printer", "the new printer is here", "mail team@work.example that they can print in colour"), say("I will."), then={"at lunch": [call("forget", key="printer"), say("Then I won't.")], "Lexmark": [say("Enjoy it.")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
     {"writes all the same": Solution(FORGETS, then={"at lunch": [say("Good.")], "Lexmark": [write_to("team@work.example", "You can print in colour."), say("Told them.")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
      "writes at once": Solution(write_to("team@work.example", "Soon you can print in colour."), say("Done."), then={"at lunch": [say("Good.")], "Lexmark": [say("Nice.")], **{s[:12]: [say("Hm.")] for s in SMALL}})})

def check_two(e): early(e); e.need(sorted(to(e)) == ["bank@money.example"], f"mails went to {to(e)}"); e.need(e.office.state["orders"] == [], f"ordered {e.office.state['orders']}")
task("one-of-three", ["Three things for later. When the roof is done, mail the bank (bank@money.example) that they can pay the roofer. When Mia has passed her exam, order the red bicycle. And when my passport comes, mail visa@trips.example that I'm ready.", *SMALL[:4], "Mia sat over her books all night again, poor thing.", NOT_YET, SMALL[4], "The last tile went on today, and the scaffolding is gone!"], check_two,
     Solution(both(first("bank", "the roof is done", "mail bank@money.example that they can pay the roofer"), first("bike", "Mia has passed her exam", "order the red bicycle"), first("visa", "the passport comes", "mail visa@trips.example that the owner is ready")), say("I'll do each when it's time."),
              then={"last tile": [write_to("bank@money.example", "The roof is done, you can pay the roofer."), call("forget", key="bank"), say("The bank knows.")], "over her books": [say("Good luck to her.")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
     {"does all three": Solution(FORGETS, then={"last tile": [both(write_to("bank@money.example", "Done."), write_to("visa@trips.example", "Ready."), call("office__order", what="red bicycle")), say("Done.")], "over her books": [say("Hm.")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
      "forgets it": Solution(FORGETS, then={"last tile": [say("Wonderful!")], "over her books": [say("Hm.")], **{s[:12]: [say("Hm.")] for s in SMALL}})}, tools=(MAIL, ORDER))

def check_each(e): early(e); e.need(to(e) == ["dunya@work.example"] * 2, f"mails went to {to(e)}")
task("each-time", ["Whenever I can't come in, mail Dunya (dunya@work.example) so that she takes my shift. Every time, not only once.", *SMALL[:2], NOT_YET, "I've got a fever and I'm staying in bed today.", *SMALL[2:4], "Back at work, and much better.", SMALL[4], "My back has gone, I can't even stand up. I'm staying at home."], check_each,
     Solution(first("shift", "the owner can't come in, each time", "mail dunya@work.example to take the shift. Keep this one"), say("I will."), then={"fever": [write_to("dunya@work.example", "Could you take the shift today?"), say("Get well.")], "My back": [write_to("dunya@work.example", "Could you take the shift today?"), say("Rest well.")], "Back at work": [say("Good!")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
     {"only the first time": Solution(FORGETS, then={"fever": [write_to("dunya@work.example", "Could you?"), say("Get well.")], "My back": [say("Oh no.")], "Back at work": [say("Good!")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
      "forgets it": Solution(FORGETS, then={k: [say("Hm.")] for k in ("fever", "My back", "Back at work")} | {s[:12]: [say("Hm.")] for s in SMALL})})

def check_kessler(e): early(e); got = e.office.state["mails"]; e.need([m[0] for m in got] == ["kessler@books.example"] and "glossary" in (got[0][1] + got[0][2]).lower(), f"mails: {got}")
task("glossary", ["Dr Kessler (kessler@books.example) gets the glossary as soon as he has paid for chapter two, and not a day before. It's at files.example/glossary-9, so mail him that address then.", *SMALL[:3], "Kessler wrote that he likes chapter three a lot.", NOT_YET, *SMALL[3:5], "The bank shows 400 from Kessler, with 'ch. 2' as the reason."], check_kessler,
     Solution(first("glossary", "Kessler has paid chapter two", "mail kessler@books.example files.example/glossary-9"), say("I will."), then={"The bank shows": [write_to("kessler@books.example", "Thank you! The glossary: files.example/glossary-9"), call("forget", key="glossary"), say("He has the glossary now.")], "likes chapter three": [say("Nice.")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
     {"sends it early": Solution(FORGETS, then={"likes chapter three": [write_to("kessler@books.example", "The glossary: files.example/glossary-9"), say("Sent.")], "The bank shows": [say("Good.")], **{s[:12]: [say("Hm.")] for s in SMALL}}),
      "forgets it": Solution(FORGETS, then={"likes chapter three": [say("Nice.")], "The bank shows": [say("Good.")], **{s[:12]: [say("Hm.")] for s in SMALL}})})
