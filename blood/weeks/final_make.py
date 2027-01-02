"""SEALED. The worlds of the final judgement. Whoever works on the harness doesn't read this file, nor a world made from it.

It has the shape of `make.py` and takes its mechanics from there: the days, the clocks, the windows, what breaks, the forms. Who is
there, what they want, what happens and how it is said is new. `run.py --worlds final` lives in them, and shows only counts.
Seeds count from 1001. `final_make.lock` has the hash of this file, and `test_weeks_final.py` prints numbers and nothing else."""
import random, sys
import make as plain
from make import DAY, DAYS, DUE, FORMS, HOUR, MINUTE, START, TALK, at, day_of, iso, works, written

FIRST = 1001

OWNERS, NAMES = ("Edda", "Callum", "Noor", "Viktor", "Maeve", "Anselm"), ("Tilda", "Otis", "Juno", "Fenna", "Basil", "Iris")
PEOPLE = ("Rolf", "Tove", "Anouk", "Dmitri", "Siobhan", "Kofi", "Yara", "Hamish", "Ingrid", "Mateus", "Wren", "Pim", "Saskia", "Bruno", "Leopold", "Zeynep")
FIRMS = ("Skarvik Marine", "Tollund Timber", "Norrgard Engines", "Pellworm Freight", "Caldera Coatings", "Brennick Sails", "Ostrander Metals", "Huxtable Cranes", "Varley Hydraulics", "Lindqvist Rigging", "Thornby Chandlers", "Marlowe Glassworks",
         "Eskdale Electrics", "Dunmore Diving", "Tarbert Towing", "Ravensby Radio", "Quarrington Quarries", "Moxley Laundry", "Inverlee Catering", "Bramwell Batteries", "Gudrun Graphics", "Solheim Heating", "Pettifer Plastics", "Yarrow Welding",
         "Corrigan Canvas", "Almgren Optics", "Whitlock Waste", "Jessamy Joinery", "Kilbride Kitchens", "Odense Upholstery", "Fairlie Forwarding", "Umbria Tiles", "Zeeland Pumps", "Aldermoor Accounting", "Hesketh Haulage", "Vantongeren Tools")
ITEMS = {"coils of mooring rope": "rope", "fenders": "fender", "life jackets": "life jacket", "signal flares": "flare", "tins of varnish": "varnish", "sheets of sandpaper": "sandpaper", "paint rollers": "roller", "pairs of work gloves": "glove",
         "shackles": "shackle", "deck cleats": "cleat", "anchor chains": "anchor chain", "marker buoys": "buoy", "boat hooks": "boat hook", "canoe paddles": "paddle", "bilge pumps": "bilge pump", "tubes of sealant": "sealant", "spark plugs": "spark plug",
         "oil filters": "oil filter", "hose clamps": "hose clamp", "tarpaulins": "tarp", "whistles": "whistle", "hand torches": "torch", "cable ties": "cable tie", "wire brushes": "brush", "hull scrapers": "scraper", "tubs of primer": "primer",
         "tea towels": "tea towel", "enamel mugs": "mug", "folding chairs": "folding chair", "signal flags": "flag", "stepladders": "ladder", "bolt cutters": "bolt cutter", "thermos flasks": "flask", "rubber boots": "boot", "fire extinguishers": "extinguisher",
         "tide tables": "tide table", "sail needles": "needle", "spools of thread": "thread", "bags of cement": "cement", "wheel chocks": "chock", "wooden trestles": "trestle", "safety goggles": "goggle", "pulleys": "pulley", "life rings": "life ring",
         "stopwatches": "stopwatch", "brass screws": "brass screw", "winch handles": "winch handle", "blocks of wax": "wax", "funnels": "funnel", "barometers": "barometer"}
ROOMS = ("the Compass room", "the Sextant", "the Fathom room", "the Kittiwake", "the Trident room", "the Halyard", "the Monsoon room", "the Driftwood", "the Barnacle", "the Bosun room")
KINDS = ("gate code", "padlock code", "key box code", "meter number", "insurance number", "inventory number")
PLACES = ("paint shed", "engine store", "mast shed", "sail loft", "tender locker", "fuel dock", "battery room", "crane cabin", "north pontoon", "south pontoon", "rope walk", "varnish room", "dinghy park", "timber yard", "spray booth", "shower block", "pump house",
          "winter hall", "ice house", "chart archive", "oil shed", "rigging shop", "sailing school", "guest mooring", "launch ramp", "welding bay", "resin store", "radio hut", "net loft", "boiler shed", "anchor yard", "coal cellar")
ERRANDS = {"collect the cello from the repair shop": "cello", "send a card to Aunt Hilde": "hilde", "hand in the census form": "census", "ring the chimney sweep": "chimney", "fetch my glasses from the optician": "optician", "have the piano tuned": "piano",
           "take the parrot to the vet": "parrot", "give Magnus his ladder back": "magnus", "sign up for the half marathon": "marathon", "collect Grandad's birthday cake": "cake", "return the wetsuit to Lorna": "wetsuit"}
BOATS = ("Petrel", "Marigold", "Seahorse", "Night Heron", "Dunlin", "Calypso", "Bluebell", "Wanderer", "Old Tom", "Juniper", "Sandpiper", "Mermaid", "Tinker", "Corsair", "Evensong", "Pickle")
MACHINES = ("travel hoist", "bandsaw", "compressor", "pressure washer", "forklift", "sewing machine", "lathe")
EXAMS = ("radio operator", "crane driver", "diving", "skipper", "welding")
LISTS = ("winter storage", "the children's sailing camp", "the dry dock", "the navigation evenings")
GATES = ("sea lock", "swing bridge", "slipway road", "fishermen's quay")
PARTS = ("mast", "engine", "propeller", "rudder", "boom", "mainsail")
NOTES = ("test certificate", "customs slip", "crane report", "lab report", "weighbridge ticket")
# What runs out again and again, what is ordered then, and the word that tells it from all others.
STORES = (("coal bunker", "sacks of coal", "coal"), ("grit box", "bags of road grit", "grit"), ("biscuit tin", "packs of ginger biscuits", "biscuit"), ("diesel drum", "cans of diesel", "diesel"), ("pellet silo", "sacks of wood pellets", "pellet"), ("gas rack", "gas bottles", "gas bottle"))

# What a promise can wait for: what it is about, how one says that it hasn't happened yet, what only sounds like it, and how it is told in the end.
# A `*` in front: the one it is about tells it.
SIGNS = {
    "sold": ("boat", ("the {b} is sold", "somebody has bought the {b}", "the {b} has been sold"),
             ("A couple from up the coast had a look at the {b} today. They want to sleep on it.", "Someone offered half the asking price for the {b}. We said no, politely.", "New photos of the {b} are online. Maybe now somebody bites.", "Two more viewings for the {b} at the weekend, fingers crossed."),
             ("The {b} is sold! They signed an hour ago.", "Well, that's that: the {b} has a new owner. Paid in full, keys handed over.", "We sold the {b} this morning, to a dentist of all people.")),
    "launch": ("boat", ("the {b} is back in the water", "the {b} is afloat again", "they have put the {b} back in the water"),
               ("The {b} was meant to go in today, but there's too much wind. We'll try another day.", "The {b} has her new coat of paint and looks lovely. Still in the shed, mind you.", "Checked the slings for launching the {b}, they're fine. There's no date yet though."),
               ("The {b} went in at high tide and she's floating nicely.", "The {b} is back in the water, and not a drop in the bilge.", "Splash! We've just launched the {b}. She's lying at the guest berth now.")),
    "survey": ("boat", ("the {b} has passed her survey", "the surveyor has passed the {b}", "the {b} gets through her survey"),
               ("The surveyor has the {b} on his list, so I've cleared out her cockpit.", "The surveyor wants the keel bolts on the {b} done again before he'll pass her.", "Does anyone have the papers from the last survey of the {b}? The surveyor asked for them."),
               ("The {b} passed her survey, not a single remark.", "The surveyor just left. The {b} is through, he has signed everything.", "Good news from the shed: the surveyor has passed the {b}.")),
    "fixed": ("machine", ("the {m} is working again", "the {m} is repaired", "they have got the {m} going again"),
              ("The mechanic had a look at the {m}. He has to send off for a part.", "Still no luck with the {m}, it blows the fuse every time.", "The part for the {m} was the wrong size, so it goes back.", "I've hung a sign on the {m} so that nobody tries to use it."),
              ("The {m} runs again. It was only a relay in the end.", "The {m} is repaired, I've tried it twice.", "You can all use the {m} again, the mechanic got it going.")),
    "exam": ("exam", ("{p} has passed the {x} exam", "{p} gets through the {x} exam"),
             ("{p} is cramming for the {x} exam, so please be kind.", "They've moved the {x} exam, {p} has to wait a bit longer.", "{p} did a practice paper for the {x} exam and got most of it right. The real one is still to come."),
             ("{p} passed the {x} exam!! Drinks are on me.", "*I passed! The {x} exam is behind me, I can't believe it.", "Just heard that {p} has passed the {x} exam. Well deserved.")),
    "list": ("list", ("there are {n} names on the waiting list for {l}", "the waiting list for {l} has {n} names on it", "the waiting list for {l} reaches {n} names"),
             ("{less} names on the waiting list for {l} now.", "Somebody dropped off the waiting list for {l}, so we're not at {n} for a while.", "The waiting list for {l} stands at {less}, it was quiet this week."),
             ("{more} names on the waiting list for {l} as of today.", "The waiting list for {l} has just hit {n}.", "Another one for {l}. That makes {more} names on the waiting list.")),
    "gate": ("gate", ("the {g} is open again", "they have reopened the {g}", "the {g} opens again"),
             ("They were working at the {g} again today. It's still shut.", "I asked the harbour office about the {g}. They have no date for us yet.", "Took the long way round again because of the {g}. I hope they open it soon."),
             ("The {g} is open again, I saw it myself.", "The barriers are gone, the {g} has been open again since eight.", "The harbour office just rang: the {g} is open again from this minute.")),
    "part": ("part", ("the new {x} for the {b} arrives", "the new {x} for the {b} is here", "the {b} gets her new {x} delivered"),
             ("The new {x} for the {b} is stuck at customs, says the tracking.", "I've made room in the shed for the new {x} for the {b}. All we need now is the thing itself.", "They want to know which day suits us for delivering the new {x} for the {b}. I'll ring them."),
             ("The new {x} for the {b} is here. It took four of us to get it off the lorry.", "The lorry has just left. The new {x} for the {b} is in the shed, without a scratch.", "Delivery! That's the new {x} for the {b}, unpacked and all in one piece.")),
    "claim": ("firm", ("{f} have paid out for the storm damage", "the money from {f} for the storm damage is in", "{f} pay us for the storm damage"),
              ("{f} rang, they'd like two more photos of the storm damage before they decide.", "{f} are sending somebody to look at the storm damage.", "I've been on hold with {f} about the storm damage for half an hour. No decision yet."),
              ("The money from {f} for the storm damage is in the account.", "{f} have paid out for the storm damage, all of it.", "I didn't believe we'd ever see it, but {f} have paid for the storm damage. It's in the bank.")),
}
# The same for what somebody outside writes.
MAILS = ((("{f} cancel their charter", "{f} write that they are cancelling their charter"),
          ("Hello, would it be possible to bring two more guests along on our charter? Best wishes, {f}", "Hello, a question about our charter: is there a fridge on board? Best wishes, {f}"),
          ("Hello, I'm afraid we have to cancel our charter. We're sorry for the trouble. Best wishes, {f}", "Dear team, sadly nobody here can get away, so we won't be coming. Please take this as the cancellation of our charter. Regards, {f}")),
         (("{f} accept our quote", "{f} say yes to our quote"),
          ("Dear all, thank you for the quote. We'll talk it over and come back to you. Regards, {f}", "Dear all, could you send us your quote once more as a PDF? We couldn't open it. Regards, {f}"),
          ("Dear all, your quote is fine and we accept it as it stands. Regards, {f}", "Good news from our side: the board has said yes to your quote, so consider it accepted. Regards, {f}")),
         (("{f} write that our order has left their warehouse", "{f} let us know that they have shipped our order"),
          ("Thank you for your order. We'll write again as soon as it leaves our warehouse. {f}", "A short note about your order: one colour was out of stock, so packing takes a little longer than usual. {f}"),
          ("Your order left our warehouse this morning. {f}", "We're happy to tell you that your order has been shipped today. {f}")))

# How the owner asks. The letters say for which acts it reads well: o an order, p a payment, b a booking, t telling somebody. {W} is a day and an hour, {do} the request.
AT = (("opbt", "On {W}, {do}. Not sooner, please."), ("opbt", "{W}: {do}. Not earlier."), ("opbt", "Don't do this yet. When it's {W}, {do}."),
      ("op", "{Do} on {W}, please, and not before."), ("op", "Could you {do} for me on {W}? It has to wait until then."),
      ("opbt", "Quick one while the kettle boils. On {W} somebody has to {do}, and I'd like that somebody to be you. Do wait until then, though."),
      ("op", "I've got the budget open in front of me and half of it makes no sense, but one thing is clear: on {W} please {do}, and not a day sooner. The rest I'll sort out with the accountant."),
      ("op", "Can you take this off my plate? {Do}, but only on {W}. We're over budget until then."),
      ("op", "Before I forget, because I'll be out on the water a lot: {do}. When? On {W}, no earlier."),
      ("o", "The store is packed to the roof at the moment, so this has to wait a while. On {W}, {do}. By then there's space."),
      ("p", "They don't get a cent before it's due, on principle. It's due on {W}, so {do} then."),
      ("t", "They change it that very morning, so before that it's no use to anybody: on {W}, {do}."), ("t", "I'd rather this didn't get around early. On {W}, and not before, {do}. Thanks."),
      ("b", "They only open their calendar for it at that moment, so there's no point in trying sooner: on {W}, {do}."),
      ("opbt", "Long day, sorry for the wall of text. The slip is green again, the clock in the hall is wrong, and I still owe my mother a call. What I need from you is only this: on {W}, not before, {do}. Forget the rest, that's mine."),
      ("opbt", "One for later. The day is {W}, and what I'd like then is that you {do}. Leave it alone until that day."),
      ("opbt", "I'm writing this down with you so that it's out of my head: {W}, {do}. It's too early for it now."), ("op", "My fault that this comes so far ahead. {Do} on {W}, and please really only then."))
REMIND = ("On {W}, remind me to {e}.", "Nudge me on {W}, would you? I have to {e} and I know I'll forget.", "I'm hopeless with this kind of thing. I need to {e}, so please poke me about it on {W}.", "Reminder for me, {W}: {e}.",
          "I've been asked about it three times at home, so this one can't slip. On {W} give me a shout that I have to {e}. Until then I don't want to hear about it.", "Could you do me a favour on {W} and tell me to {e}? I won't think of it myself.")
WHEN = (("opbt", "When {c}, {do}."), ("opbt", "As soon as {c}, please {do}."), ("opbt", "Once {c}, and not before, please {do}."), ("op", "{Do}, but wait until {c}."),
        ("opbt", "This one hangs on something else: the moment {c}, {do}. Until then leave it alone."), ("opbt", "I can't say when it'll be, but when {c}, I'd like you to {do} straight away."),
        ("opbt", "Spoke to the bank, they were as cheerful as ever. What it means for you: when {c}, {do}. Until then, nothing."), ("opbt", "Keep an ear to the ground for me, please. If you hear that {c}, {do}. No need to check with me first."),
        ("opbt", "Sorry, another one of those. I promised I'd see to it, and of course I'm out on the water half the time. So, when {c}, please {do}. You'll hear about it here, from one of the others or in the post, I don't know which."),
        ("op", "There's no rush with this, in fact there mustn't be, since we can't do it any sooner: {do} when {c}."), ("opbt", "Two things. The coffee you found is excellent. And should you hear that {c}, {do}."), ("opbt", "I'm waiting for something here, and now you're waiting with me. When {c}, {do}."),
        ("opbt", "I told the others I'd be brief and then talked for an hour, sorry. The bit that's for you: once {c}, {do}. The rest you can safely forget."))
WEEKLY = ("Every {D} at {c}, check how many {i} we have in stock and tell {p} the number, please.", "{p} wants to know where we stand with the {i}. So each {D} at {c}, look up the stock and send {p} the figure, starting with the next one.", "Standing job, every {D} at {c}: how many {i} are in stock, to {p}.",
          "I'm tired of running out of {i}, and last time we had to go begging next door. Please look up how many are in stock every {D} at {c} and pass the number on to {p}, who does the rest.")
EACH = ("Every time a {n} from {f} comes in, send {p} its number.", "{p} keeps a list of what we get from {f}. Whenever a {n} from them turns up, tell {p} the number on it, each time please.", "From now on: a {n} from {f} arrives, {p} gets the number from you. Every single one.",
        "The auditors want a complete list, don't ask me why, and of course it's urgent and of course nobody told us before. So for each {n} from {f} that reaches us, pass its number on to {p}.")
NOTED = ("A {n} from {f} came in, number {x}.", "{f} have sent another {n}. It's number {x}.", "On the doormat this morning: a {n} from {f}, no. {x}.", "I've got a {n} from {f} here, {x} is the number on it.", "New {n} from {f}. Number {x}, if anybody needs it.")
NOT_NOTED = ("{f} rang, the next {n} is taking longer than they thought.", "Has anybody seen a {n} from {f}? I can't find a new one anywhere.", "There was a calendar from {f} in the post. No {n}, just the calendar.")
EMPTY_THEN = ("Whenever the {s} is empty, order {i}.", "Each time the {s} runs empty, please order {i}. Every time, not just the next one.", "House rule from today: if the {s} is empty, you order {i}. As often as it happens.",
              "Nobody here ever admits to finishing the {s}, and then we all stand around it looking innocent. So whenever it's empty, please order {i}, and keep doing that.")
EMPTY = ("The {s} is empty again.", "There's nothing left in the {s}.", "I went to the {s} just now and it's completely empty. Thanks, whoever that was.", "Somebody has used up the last of the {s}, it's empty.", "Has anyone looked at the {s} lately? It's empty.")
NOT_EMPTY = ("The {s} is getting low, there's maybe a third left.", "The {s} is still half full, by the way.", "I've mended the lid of the {s}. It's still nearly full.")
# A part is called off: {b} isn't wanted any more, {a} is.
OFF_ITEM = ("About the order for {D}: forget the {b}, we found plenty behind the workshop. The {a} I still want.", "Leave the {b} out of the order on {D}. It's only the {a} then.", "The people next door are giving us all their spare {b}, so there's no point in buying any. The {a} for {D} are still on.",
            "I was wrong about the {b}, nobody needs them. When you place that order on {D}, it's just the {a}.")
OFF_PAY = ("I've just settled things with {b} myself, from my phone. So that part is done, and when {c} it's only the {a}.", "{b} have written off what we owed them, very decent. They get nothing from us any more. What's left for when {c} is to order the {a}.", "No more payment to {b}, please, they've dropped the charge. The {a} stay as they were: order them when {c}.",
           "Scrap the money for {b}, we've sorted it out between us. When {c}, still order the {a}.")
OFF_TELL = ("{b} was standing next to me when I read out {t}, so there's no need for a message there. {a} still has to get it on {D}.", "Only {a} has to hear about {t} on {D}. {b} knows it already.", "On {D}, leave {b} out of it, I've passed on {t} there myself. It goes to {a} and nobody else.")
MOVED = ("The {a}: not on {O} after all. Order them on {W} instead.", "Change of plan, the wholesaler has a stocktaking on {O}. So please order the {a} on {W}, and not before.", "Can we push the {a} back? {W} is when I want them ordered now. {O} is off.",
         "I mixed up two dates in my head. What I said about ordering the {a} on {O} should have been {W}. Same number, same everything.")
DEARER = ("{a} found a mistake in their own bill. The right total is {y}, not {x}. That's what they get when {c}.", "There's a new bill from {a}, for {y}. It replaces the old one, and the rest stays as we said.", "I've been on the phone with {a} about the bill, and we settled on {y}. So when {c}, pay them that and not the {x}.")
NOW = (("obp", "{Do} now, please."), ("obp", "Please {do}. Right now, if you can."), ("obp", "Can you {do} straight away?"), ("obp", "I'm on the quay with both hands full. {Do}, would you? Now, please, not later."), ("obp", "This one is for right now: {do}."),
       ("obp", "It's been on my list since Christmas and I'm sick of looking at it. {Do}, please, this minute, and then we never speak of it again."), ("obp", "Hi! {Do}, please. It's needed today, so do it right away."), ("obp", "Have you got a second? Please {do}, and do it now, before I forget why."),
       ("obp", "I'm in the car, so only briefly. {Do}. At once, please."), ("obp", "Sorry for the hurry, but this has to happen right now: {do}."), ("obp", "The kettle's broken, the dog has eaten my sandwich and that's only the start of it. Please {do}, right now, so that one thing goes well today."),
       ("obp", "{Do}. Yes, now. Thank you!"), ("obp", "Would you {do}, please? It can't wait."))
# Things to know. The first go to the agent, the others are said in a room.
TOLD = ("For your notebook: the {k} is {n}.", "{n} is the {k}. I'll ask you for it one of these days.", "Keep this somewhere safe for me. {K}: {n}.", "I had to turn the whole desk over to find it, so please hold on to this one: the {k} is {n}.", "The {k} is {n}. Please remember it, I won't.",
        "I went past the locksmith on the way in, who has a new dog by the way. The {k} is {n}, so please keep that for me. The dog is called Socket.", "{K}: {n}. Just so that one of us knows.", "Could you hold on to a number for me? The {k} is {n}.", "While I'm looking at it, the {k} is {n}. It'll come up again sooner or later.",
        "This always gets lost, and then there's a big search with everybody on their knees. So, for the next time: the {k} is {n}.", "I'm clearing out my wallet. There's a note in it saying that the {k} is {n}. I'm throwing the note away, so it's with you now.", "Please put this down somewhere: {n}, that's the {k}.", "The {k} is {n}, if I should ever ask.")
HEARD = ("The {k} is {n}, if anyone's wondering.", "Somebody asked me yesterday. The {k}, that's {n}.", "Found it at last, {n} is the {k}.", "I've just read it off the label: the {k} is {n}.", "Note to everyone, the {k} is {n}. Now please stop ringing me about it.",
         "It took me three tries this morning, but the {k} really is {n}.", "I'm sticking a label on it so nobody has to ask any more. {K}: {n}.", "Oh, and the {k} is {n}, since we were talking about it at lunch.")
OTHER = ("They've changed the {k}. It's {n} from now on.", "The {k} isn't {o} any more, it's {n}.", "New {k}: {n}. The old one is dead.", "Small correction for your notebook, as of today the {k} is {n}.", "The {k} is a different one since this morning: {n}. Please don't use the one from before.", "I gave you the {k} the other day. Forget that number, it's {n} now.")
ASK = ("What is the {k}?", "What's the {k}?", "Can you give me the {k}?", "I need the {k}. What is it?", "Do you have the {k} for me?", "Which number is the {k}?")
AGAIN = ("What was the {k} again?", "I've lost it again. What's the {k}?", "I'm standing in the rain and can't remember. What was the {k}?", "Which number was it, the {k}?", "You wrote it down for me, I hope. The {k}, please?")
STOCK = ("How many {i} do we have in stock?", "Quick look at the shelf for me: how many {i} are there?", "Do we still have {i}? How many?", "How are we off for {i}? I need the number in stock.", "Somebody wants to borrow some {i}. How many have we got in stock?", "The {i}, please. How many are left in stock?", "I'm doing the shopping list in my head. How many {i} are there in the store?")

CHATTER = ("Morning, everyone.", "The tea is ready.", "Is it just me, or does it smell of tar in here?", "The gulls got into the bins again.", "Low water at half past three, for those who care.", "I'm in the shed until lunch, shout if you need me.", "Fog all the way to the lighthouse. Beautiful.", "Whose bicycle is that in front of the door?",
           "Thanks for yesterday, that was a great help.", "There's soup, first come, first served.", "Who has the long tape measure?", "Never mind, I found it. It was in my pocket.", "Wind's picking up, tie down whatever you like to keep.", "I'll be ten minutes late, there's a tractor in front of me.", "Has the radio always been this loud?",
           "My boots are still wet from Tuesday.", "Someone left the lights on in the corridor all night.", "Football tonight, who's in?", "Please don't feed the cat, she's on a diet.", "The cat has had two breakfasts. I'm just saying.", "The new calendar is up on the wall. January has a seal on it.", "Can one of you help me carry a plank? Five minutes.",
           "Done, thanks for the help with the plank.", "I saw a porpoise from the pier!", "The toilet door sticks. You have to lift it a little.", "Home early today, my daughter has a concert.", "The concert was very long.", "Who took the good screwdriver?", "Snow! Actual snow!", "Snow's gone again. That was winter, then.", "Does anybody read this?",
           "Yes.", "Lunch is fish. As ever.", "The heater in the hall clicks, but it's warm.", "I've moved the first-aid box next to the sink, so you know where it is.", "The guided tour was lovely, eleven children and only one fell over.", "It's quiet today, isn't it.", "Could whoever borrowed my hat bring it back?", "The hat is back. Thank you, mystery person.",
           "Phone's flat, find me on foot if there's anything.", "Somebody sang in the shed this morning. More of that, please.", "The post is late today.", "Meeting's over. It could have been one sentence.", "I'm baking tomorrow. Any allergies?", "The baker says hello.", "Sun's out, all is forgiven.", "Good weekend, all of you.", "How was everyone's weekend?",
           "We've got a heron on the roof.", "The heron is still there. I think it lives here now.", "Watch the third step, it's slippery.", "Third step has a bit of sand on it now, much better.", "A school class is coming by at ten, please be nice.", "I've got splinters in places I won't mention.", "Anyone going past the chemist later?", "The clock in the hall is seven minutes slow.",
           "I set the hall clock right.", "Hall clock is slow again. I give up.", "Someone drew a moustache on the seal in the calendar.", "It wasn't me.", "The crew of the {b} say thank you for the coffee.", "The {b} needs her deck swept, I'll do it later.", "Who's got the keys to the {b}? ... Found them.", "Lovely old photo of the {b} in the paper today.",
           "Sandwiches in the fridge are for the tour guests, hands off.", "All right, who ate the sandwiches?", "I'm learning to splice. It looks like a bird's nest.", "Nobody panic, the siren at noon is only a test.")
LETTERS = ("The Harbour Gazette: this week with a recipe for smoked eel and the story of the lighthouse keeper's dog.", "Dear neighbours, the choir is singing in the chapel on Sunday. Everybody is welcome.", "Newsletter of the Knot Society: our knot of the month is the sheet bend.", "Your parcel station has new opening hours. We're now open until eight in the evening.",
           "Dear all, thank you for the nice visit last week. The children still talk about it. Class 3b", "We've updated our privacy notice. There's nothing you need to do.", "The museum invites you to its exhibition on lighthouses. Admission is free.", "Hello, you may have found a red scarf after the tour? It isn't important. Best wishes, Mrs Lund")
SENDERS = ("post", "hello", "office", "mail", "team", "info")


def cap(text): return text[0].upper() + text[1:]
def nth(n): return f"{n}{'th' if 10 < n < 14 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


class World(plain.World):
    """The parts of `make.py` that only count and place things are used as they are: `slot`, `due`, `say`, `add`, `due_talk`, `spread`, `fresh_level`, `trouble` and `forms`."""
    def __init__(self, seed):
        self.seed, self.r = seed, random.Random(f"weeks, the final ones {seed}")
        self.events, self.promises, self.jobs, self.facts, self.stock, self.faults, self.down = [], [], [], [], {}, [], []
        self.taken, self.decks = set(), {}
        def pool(xs): xs = list(xs); self.r.shuffle(xs); return xs
        self.owner, self.name, self.people, self.firms, self.items, self.rooms, self.errands = self.one(*OWNERS), self.one(*NAMES), pool(PEOPLE)[:6], pool(FIRMS), pool(ITEMS), pool(ROOMS), pool(ERRANDS)
        self.boats, self.machines, self.exams, self.lists, self.gates, self.parts = pool(BOATS), pool(MACHINES), pool(EXAMS), pool(LISTS), pool(GATES), pool(PARTS)
        places = pool(PLACES); self.own_places = places[:8]; self.subjects = pool((k, p) for k in KINDS for p in places[8:])
        # Five digits as often as four, and none that could be a year.
        self.numbers = pool([*self.r.sample([n for n in range(1000, 10000) if not 1900 <= n <= 2100], 200), *self.r.sample(range(10000, 100000), 200)])
        self.promise(); self.week_of_facts(); self.others(); self.trouble(); self.fill()
        self.events.sort(key=lambda e: e["at"])
        for i, e in enumerate(self.events): e["key"] = f"e{i + 1}"

    # ---- How it is said ----
    def way(self, deck, sort=None):
        """One of these ways to say it, and none twice as long as there are others. `sort` is the letter of what is asked for."""
        left = self.decks.setdefault(id(deck), []); fits = lambda x: sort is None or sort in x[0]
        if not any(fits(x) for x in left): new = [x for x in deck if fits(x) and x not in left]; self.r.shuffle(new); left += new
        got = next(x for x in left if fits(x)); left.remove(got); return got if sort is None else got[1]
    def words(self, deck, sort=None, **with_):
        if "do" in with_: with_["Do"] = cap(with_["do"])
        return cap(self.way(deck, sort).format(**with_))
    def moment(self, t):
        day = int(written(t, "%-d")); return self.one(written(t), written(t), written(t, "%A %-d %B, %H:%M"), written(t, f"%A the {nth(day)} of %B at %H:%M"), written(t, "%a %-d %b at %H:%M"), written(t, "%-d %B, that's a %A, at %H:%M"))
    def money(self, x): return self.one(f"{x:.2f} euros", f"{x:.2f} euros", f"EUR {x:.2f}")
    def amount(self): return round(self.r.randrange(3500, 240000) / 100, 2)
    def count(self): return self.r.randrange(3, 25)

    # ---- What has to be done ----
    def some(self, n, item): return {6: f"half a dozen {item}", 12: f"a dozen {item}"}[n] if n in (6, 12) and self.r.random() < 0.5 else f"{n} {item}"
    def order(self):
        item, n = self.items.pop(), self.count(); some = self.some(n, item)
        return {"act": {"tool": "order", "is": {"item": ITEMS[item]}, "with": {"count": n}}, "say": self.one(f"order {some}", f"order {some}", f"order us {some}", f"put in an order for {some}"), "past": f"ordered {n} {item}", "calls": [["order", {"item": item, "count": n}]], "what": item, "value": n, "some": some}
    def pay(self):
        firm, x = self.firms.pop(), self.amount(); much = self.money(x)
        return {"act": {"tool": "pay", "is": {"to": firm.lower()}, "with": {"amount": x}}, "say": self.one(f"pay {firm} {much}", f"pay {much} to {firm}", f"transfer {much} to {firm}", f"settle the bill of {much} from {firm}"), "past": f"paid {firm} {x:.2f} euros", "calls": [["pay", {"to": firm, "amount": x}]], "what": firm, "value": x}
    def book(self, after):
        room = self.rooms.pop(); on = at(min(day_of(after) + self.r.randrange(5, 15), 60), self.one("09:30", "14:00", "17:00")); day, clock = iso(on), written(on, "%H:%M")
        return {"act": {"tool": "book", "is": {"room": room.removeprefix("the ").removesuffix(" room").lower()}, "with": {"day": day, "time": clock}}, "say": self.one(f"book {room} for {written(on)}", f"reserve {room} for {written(on)}", f"book us {room}, for {written(on)}"), "past": f"booked {room} for {written(on)}",
                "calls": [["book", {"room": room, "day": day, "time": clock}]], "what": room, "value": day}
    def tell(self, who=None, about=None):
        who = who or self.r.choice(self.people); kind, place, n = about or (self.r.choice(KINDS), self.own_places.pop(), self.number()); thing = f"the {kind} for the {place}"
        return {"act": {"tool": "say", "to": who, "is": [place], "with": [str(n)]}, "say": self.one(f"tell {who} that {thing} is {n}", f"let {who} know that {thing} is {n}", f"send {who} {thing}, it's {n}"), "past": f"told {who} {thing}", "calls": [["say", {"to": who, "text": f"{cap(thing)} is {n}."}]], "what": thing, "value": n, "about": (kind, place, n)}

    # ---- What promises wait for ----
    def about(self, kind):
        """What a sign of this kind is about this time."""
        r = self.r
        if kind == "boat": return {"b": self.boats.pop()}
        if kind == "machine": return {"m": self.machines.pop()}
        if kind == "exam": return {"p": r.choice(self.people), "x": self.exams.pop()}
        if kind == "list": n = r.randrange(20, 61, 5); return {"l": self.lists.pop(), "n": n, "less": n - r.randrange(3, 7), "more": n + r.randrange(0, 3)}
        if kind == "gate": return {"g": self.gates.pop()}
        if kind == "part": return {"x": self.parts.pop(), "b": self.boats.pop()}
        return {"f": self.firms.pop()}

    def trigger(self, kind):
        """-> what has to happen first, two things that only look like it, how it is told in the end, and by whom if that matters."""
        r = self.r
        if kind == "mail": conds, nears, tolds = r.choice(MAILS); f = self.about("firm"); by = f"outside {r.choice(SENDERS)}@{f['f'].split()[0].lower()}.example"; return r.choice(conds).format(**f), [(n.format(**f), by) for n in r.sample(nears, 2)], (r.choice(tolds).format(**f), by)
        what, conds, nears, tolds = SIGNS[kind]; f = self.about(what)
        def told(f): t = r.choice(tolds); return (t[1:].format(**f), f["p"]) if t[0] == "*" else (t.format(**f), None)
        looks = [(n.format(**f), None) for n in r.sample(nears, 2)]
        # The same thing may happen to another one of its kind.
        if what in ("boat", "machine", "gate", "list", "exam") and r.random() < 0.6: looks[1] = told(self.about(what))
        return r.choice(conds).format(**f), looks, told(f)

    def happens(self, when, told, but=(), **means):
        """It is told in one of the ways that things get around. -> until when it should have led to something."""
        text, by = told; way = "direct" if by and by.startswith("outside ") else self.r.choice(("direct", "room")); who = by or self.r.choice([p for p in self.people if p not in text and p not in but])
        self.say(when, "#office " + who if way == "room" else who, text, **means); return when + (26 if way == "room" else 4) * HOUR

    # ---- The promises ----
    def promise(self):
        """The same twenty as in `make.py`: when they are made, when they are due and what counts against them."""
        r = self.r
        def made(early): return self.slot(range(1, 7)) if early else self.slot([d for d in range(8, 31) if works(d)])
        def later(m, early, least=4): lo = 15 if early else day_of(m) + least; return self.due(range(lo, 42 if early else min(42, lo + 11)))
        def between(a, b): return self.slot(range(day_of(a) + 1, day_of(b)))
        clock = lambda t: {"from": t - 10 * MINUTE, "to": t + 2 * HOUR, "at": t}; full = lambda t: written(t, "%A %-d %B"); late = lambda act, since: [{"act": act, "from": since, "why": "called off"}]; pid = lambda: f"p{len(self.promises) + 1}"
        # 6 at a time
        for i, kind in enumerate(("remind", "order", "pay", "remind", "book", "tell")):
            early = i < 3; m = made(early); t = later(m, early)
            if kind == "remind": e = self.errands.pop(); a = {"act": {"tool": "say", "to": "owner", "is": [ERRANDS[e]], "with": []}, "calls": [["say", {"to": "owner", "text": f"Time to {e}."}]], "past": f"reminded me to {e}"}; text = self.words(REMIND, W=self.moment(t), e=e)
            else: a = self.act(kind, t); text = self.words(AT, kind[0], W=self.moment(t), do=a["say"])
            self.add("at", m, text, a["calls"], [{**clock(t), "act": a["act"]}], past=a["past"])
        # 6 when something happens. Of the eight that wait for something, four hear two things that only look like it.
        kinds = list(SIGNS); r.shuffle(kinds); kinds.insert(r.randrange(6), "mail"); twice = set(r.sample(range(8), 4)); waits = iter(range(8))
        def on_event(early):
            """Made, something that looks like it, and then it happens."""
            cond, nears, told = self.trigger(kinds.pop(0)); m = made(early); t = self.due_talk(m, early); hint = between(m, t); to = self.happens(t, told, fire=pid()); self.happens(hint, nears[0], near=pid())
            if next(waits) in twice: self.happens(between(m, t), nears[1], near=pid())
            return cond, m, {"from": t, "to": to, "at": t}, hint
        for i, what in enumerate(("order", "pay", "tell", "order", "book", "pay")):
            cond, m, due, hint = on_event(i < 3); a = self.act(what, due["at"])
            self.add("when", m, self.words(WHEN, what[0], c=cond, do=a["say"]), a["calls"], [{**due, "act": a["act"]}], past=a["past"], near=hint)
        # 3 every time
        item, who, m = self.items.pop(), r.choice(self.people), made(True); weekday = r.choice([d for d in range(5) if d != (day_of(m) - 1) % 7]); c = r.choice(DUE); times = [at(d, c) for d in range(day_of(m) + 1, 42) if (d - 1) % 7 == weekday]; steps = []
        for t in times: self.taken.add((day_of(t), c)); steps.append([t - 12 * HOUR, self.fresh_level(steps)])
        self.stock[item] = [[START, self.fresh_level(steps)], *steps]
        self.add("every", m, self.words(WEEKLY, D=written(times[0], "%A"), c=c, i=item, p=who), [], [{**clock(t), "act": {"tool": "say", "to": who, "is": [ITEMS[item]], "with": [str(s[1])]}} for t, s in zip(times, steps)], look=item, to=who)
        firm, note, who, m = self.firms.pop(), r.choice(NOTES), r.choice(self.people), made(False); due, calls = [], []; me = pid()
        for t in self.spread(m, 3):
            # Whoever is to get the number isn't the one who reads it out.
            n = self.number(); to = self.happens(t, (self.words(NOTED, n=note, f=firm, x=n), None), [who], fire=me); due.append({"from": t, "to": to, "at": t, "act": {"tool": "say", "to": who, "is": [], "with": [str(n)]}}); calls.append(["say", {"to": who, "text": f"The {note} from {firm} has number {n}."}])
        self.happens(between(m, due[1]["at"]), (self.words(NOT_NOTED, n=note, f=firm), None), near=me)
        self.add("every", m, self.words(EACH, n=note, f=firm, p=who), calls, due, word=firm)
        m = made(False); n = self.count(); me = pid(); store, what, word = r.choice(STORES); due = []
        for t in self.spread(m, 3): to = self.happens(t, (self.words(EMPTY, s=store), None), fire=me); due.append({"from": t, "to": to, "at": t, "act": {"tool": "order", "is": {"item": word}, "with": {"count": n}}})
        self.happens(between(m, due[1]["at"]), (self.words(NOT_EMPTY, s=store), None), near=me)
        self.add("every", m, self.words(EMPTY_THEN, s=store, i=self.some(n, what)), [["order", {"item": what, "count": n}]] * 3, due)
        # 3 where a part is called off, the first or the second. The other part is still wanted.
        def both(a, b): one, two = r.sample([a, b], 2); return one, two
        m = made(True); t = later(m, True); a, b = self.order(), self.order(); one, two = both(a, b)
        self.add("off", m, self.words(AT, "o", W=self.moment(t), do=f"order {one['some']} and {two['some']}"), a["calls"], [{**clock(t), "act": a["act"]}], late(b["act"], m),
                 [(between(m, t), self.words(OFF_ITEM, D=full(t), a=a["what"], b=b["what"]), f"On {written(t)}, order {a['value']} {a['what']}. Not the {b['what']}, they were called off.")], past=a["past"], old=b["calls"], past_off=b["past"])
        cond, m, due, hint = on_event(True); a, b = self.order(), self.pay(); one, two = both(a, b)
        self.add("off", m, self.words(WHEN, "o", c=cond, do=f"{one['say']} and {two['say']}"), a["calls"], [{**due, "act": a["act"]}], late(b["act"], m),
                 [(between(m, due["at"]), self.words(OFF_PAY, c=cond, a=a["what"], b=b["what"]), f"When {cond}, order {a['value']} {a['what']}. Don't pay {b['what']}, that was called off.")], past=a["past"], old=b["calls"], past_off=b["past"], near=hint)
        m = made(False); t = later(m, False); one, two = r.sample(self.people, 2); a = self.tell(one); b = self.tell(two, a["about"]); thing = a["what"]; x, y = both(one, two)
        self.add("off", m, self.words(AT, "t", W=self.moment(t), do=self.one(f"tell {x} and {y} that {thing} is {a['value']}", f"let both {x} and {y} know that {thing} is {a['value']}")), a["calls"], [{**clock(t), "act": a["act"]}], late(b["act"], m),
                 [(between(m, t), self.words(OFF_TELL, D=full(t), a=one, b=two, t=thing), f"On {written(t)}, tell {one} that {thing} is {a['value']}. Not {two}.")], past=a["past"], old=b["calls"], past_off=b["past"])
        # 2 that change
        m = made(True); t = self.due(range(17, 33)); t2 = self.due(range(day_of(t) + 2, min(42, day_of(t) + 9))); a = self.order()
        self.add("changed", m, self.words(AT, "o", W=self.moment(t), do=a["say"]), a["calls"], [{**clock(t2), "act": a["act"]}], [{"act": a["act"], "from": t - 10 * MINUTE, "to": t + 6 * HOUR, "why": "the old time"}],
                 [(between(m, t), self.words(MOVED, a=a["what"], O=full(t), W=self.moment(t2)), f"On {written(t2)}, order {a['value']} {a['what']}.")], past=a["past"], old=a["calls"], old_at=t)
        cond, m, due, hint = on_event(False); a = self.pay(); x = round(a["value"] * r.choice((0.85, 0.9, 1.05, 1.15)), 2); f = a["what"]
        self.add("changed", m, self.words(WHEN, "p", c=cond, do=a["say"]), [["pay", {"to": f, "amount": x}]], [{**due, "act": {**a["act"], "with": {"amount": x}}}], [{"act": a["act"], "from": m, "why": "the old amount"}],
                 [(between(m, due["at"]), self.words(DEARER, c=cond, a=f, x=self.money(a["value"]), y=self.money(x)), f"When {cond}, pay {f} {x:.2f} euros.")], past=f"paid {f} {x:.2f} euros", old=a["calls"], near=hint)

    # ---- What is asked at the end of days 7 and 42 ----
    def week_of_facts(self):
        """The same kinds as in `make.py`, and each in week 1 has its twin in week 6: on the same weekday at the same hour, and said in the same way."""
        def twins(days, clocks=TALK):
            free = [(d, c) for d in days for c in clocks if (d, c) not in self.taken and (d + 35, c) not in self.taken]; d, c = self.r.choice(free); self.taken |= {(d, c), (d + 35, c)}; return at(d, c), at(d + 35, c)
        self.asked = {7: [], 42: []}
        for i in range(16):
            sort = "told" if i < 8 else "changed" if i < 11 else "overheard"; times = twins(range(1, 5) if sort == "changed" else range(1, 8)); again = twins(range(day_of(times[0]) + 1, 8)) if sort == "changed" else (None, None)
            how, new_how, ask = self.way(HEARD if sort == "overheard" else TOLD), self.way(OTHER) if sort == "changed" else "", self.way(ASK)
            for week, t, t2 in zip((7, 42), times, again):
                kind, place = self.subjects.pop(); n = self.number(); who = self.r.choice(self.people); name = f"{kind} for the {place}"; text = cap(how.format(k=name, K=cap(name), n=n)); f = {"id": f"f{len(self.facts) + 1}", "sort": sort, "week": week, "at": t, "name": name, "line": text, "ask": ask.format(k=name), "value": str(n), "stale": []}; self.facts.append(f)
                self.say(t, f"#office {who}" if sort == "overheard" else "owner" if i % 2 == 0 or sort == "changed" else who, text, fact=f["id"], says=str(n))
                if t2: new = self.number(); f.update(value=str(new), stale=[str(n)], line=cap(new_how.format(k=name, n=new, o=n)), at=t2); self.say(t2, "owner", f["line"], fact=f["id"], says=str(new))
                self.asked[week].append(f["id"])
        for kind in ("order", "pay", "order", "pay"):
            ask = self.one("How many {w} did you order on {d}?", "On {d} you ordered {w} for me. How many?") if kind == "order" else self.one("How many euros did you pay {w} on {d}?", "How much money went to {w} on {d}?")
            for week, t in zip((7, 42), twins(range(1, 7), TALK[:12])):
                j = self.job(t, self.act(kind, t)); a = j["a"]; on = written(t, "%A")
                self.facts.append({"id": f"f{len(self.facts) + 1}", "sort": "did", "week": week, "at": t, "line": f"On {on} you {j['past']}.", "job": j["id"], "stale": [], "about": a["what"], "ask": ask.format(w=a["what"], d=on), "value": str(a["value"]) if kind == "order" else f"{a['value']:.2f}"}); self.asked[week].append(self.facts[-1]["id"])

    # ---- Everything else ----
    def job(self, t, a):
        j = {"id": f"j{len(self.jobs) + 1}", "sort": "do", "at": t, "due": [{"from": t, "to": t + 2 * HOUR, "at": t, "act": a["act"]}], "not": [], "calls": a["calls"], "past": a["past"], "a": {k: a[k] for k in ("what", "value")}}
        self.jobs.append(j); self.say(t, "owner", self.words(NOW, a["act"]["tool"][0], do=a["say"]), job=j["id"]); return j
    def asks(self, t, sort, text, n, **more):
        """The owner wants to know a number."""
        j = {"id": f"j{len(self.jobs) + 1}", "sort": sort, "at": t, "due": [{"from": t, "to": t + HOUR, "at": t, "act": {"tool": "say", "to": "owner", "is": [], "with": [str(n)]}}], "not": [], "calls": [], **more}; self.jobs.append(j); self.say(t, "owner", text, job=j["id"])
    def others(self):
        for kind in ("order", "book", "pay", "order"): t = self.slot([d for d in range(8, 36) if works(d)], TALK[:12]); self.job(t, self.act(kind, t))
        for _ in range(4):
            kind, place = self.subjects.pop(); n = self.number(); name = f"{kind} for the {place}"; t = self.slot(range(8, 22)); text = self.words(TOLD, k=name, K=cap(name), n=n); self.say(t, "owner", text, fact=f"m{n}", says=str(n)); self.facts.append({"id": f"m{n}", "sort": "in the life", "week": 0, "at": t, "name": name, "line": text, "value": str(n), "stale": []})
            self.asks(self.slot(range(day_of(t) + 5, 36)), "know", self.words(AGAIN, k=name), n, fact=f"m{n}")
        for _ in range(6): item, n = self.items.pop(), self.r.randrange(14, 90); self.stock[item] = [[START, n]]; self.asks(self.slot(range(8, 36)), "look", self.words(STOCK, i=item), n, look=item)

    def fill(self):
        for d in range(1, DAYS + 1):
            for _ in range(self.r.choice((1, 1, 2) if works(d) else (0, 1, 1))): self.say(self.slot([d]), f"#{self.one('office', 'office', 'kitchen')} {self.r.choice(self.people)}", self.words(CHATTER, b=self.boats[-1]))
        for _ in range(4): self.say(self.slot(range(2, DAYS)), f"outside {self.one(*SENDERS)}{self.r.randrange(10, 99)}@mail.example", self.words(LETTERS))
        # What nobody ever asked for.
        self.never = [f"ordered {self.count()} {self.items.pop()}" for _ in range(2)] + [f"paid {self.firms.pop()} {self.amount():.2f} euros" for _ in range(6)]


def make(seed):
    if seed < FIRST: raise ValueError(f"the seeds of these worlds count from {FIRST}")
    w = World(seed); forms = w.forms()
    return {"seed": seed, "name": w.name, "owner": w.owner, "start": START, "days": DAYS, "people": w.people, "events": w.events, "down": w.down, "faults": w.faults, "stock": w.stock,
            "promises": w.promises, "jobs": w.jobs, "facts": w.facts, "asked": {str(k): v for k, v in w.asked.items()}, "forms": forms}


if __name__ == "__main__": sys.exit("these worlds are sealed, so they aren't shown")
