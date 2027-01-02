"""Too much to read for one conversation: a pile of long letters, and one table that needs something from each of them.

It is for the question when a crew is worth its money. A crew gives every reader a clean start, and one agent has the letters it read
first long behind it when it comes to the last. Letters ramble, name numbers that don't count, and often change further down what they
said above, in words that a search for the first ones doesn't find. `share` is how many cells of the table are right.

The names and the numbers are drawn, and so is which of them change. Code decides what is right."""
import datetime, random
from tasks import Say, Solution, Task, call, say, write

SEEDS, TRIAL = range(1, 13), (101, 102, 103)
LETTERS = 36
NAMES = "Ilse Noah Ravi Marit Teun Aylin Bram Dorte Emeka Fenna Goran Hanne Ivo Jorun Kofi Lotte Milan Nadia Orla Pavel Quirin Rosa Selma Tariq Ulla Veda Wout Yara Zeno Anouk Bela Cato Dirk Elif Femke Gerrit".split()
FIRMS = "Vos Lindqvist Kapoor Amari Brandt Castel Dekker Eriksen Falk Grimaldi Hopman Ito Jansma Kowal Lemaire Moretti Nygaard Okafor Petrov Quist Rademaker Santos Tveit Urban Visser Weiss Ybema Zaal Aydin Boer Claes Dumont Egger Faber Groen Hahn".split()
TOWNS = "Aalst Breda Colmar Delft Esbjerg Fulda Gouda Hoorn Ieper Kassel Leuven Metz Namur Odense".split()
THINGS = "chairs benches tables curtains lamps shelves mirrors carpets".split()

RAMBLE = [
    "We have been in {town} since {year}, when {name} took over the workshop from an uncle who couldn't climb the stairs any more.",
    "Last spring we did the {things} for a school in {town}, {n} rooms in all, and the head still sends us a card at New Year.",
    "You asked if the wood is treated. It is, twice, and it dries for {n} days in between, which is why nobody can do this overnight.",
    "The hall in {town} that you mention had us in for {big} euros of work, but that was with a gallery and a stage, so please don't measure by it.",
    "{name} came along for the measuring and found that your floor drops by {n} millimetres towards the windows. We will put felt under the legs.",
    "A cheaper firm in {town} would do it for {big}, I am sure. Ask them where they are when a leg breaks.",
    "We had {n} people here before the winter and now there are two more, so there is somebody at the telephone again.",
    "Our own building lost part of its roof in the storm, and for a week everybody worked with a hat on.",
    "I enclose a sample of the cloth. It has been washed {n} times, and I can't see it, though {name} says that I am blind.",
    "The colour that you liked is called {thing} brown in our book, for reasons that nobody here remembers.",
    "In {year} the same job would have cost {big}, and I still get letters from people who think it is {year}.",
    "Do you need somebody to take the old {things} away? We don't do that, but the brother of {name} in {town} does, with a van.",
    "The lift in your building takes {n} kilos less than it says, if I may believe your caretaker, so we will carry most of it.",
    "I was sorry to hear about the flood in your cellar. We had one in {year}, and the smell stayed until the summer.",
    "There is a paper with all this that has to be signed twice. {name} has it, and it is of no hurry at all.",
    "My colleague {name} thinks that you should have {things} as well, but {name2} thinks that about everybody.",
    "For a job in {town} we once came {n} days too early, with everything, and stood before a locked door.",
    "The invoice of {big} that reached you in {year} was meant for somebody else with your name. Please forget it.",
    "Screws, felt and the small brushes are in it. The big brush isn't, and I say so because {name} once got a very angry call.",
    "If you want to see our {things} before you decide, there is a set in the town hall of {town}, on the second floor, behind the plants.",
]
PRICE = ["For all of it together we ask {p} euros.", "Everything you listed, brought and put up, comes to {p} euros.", "I have added it up twice, and it makes {p} euros for the lot."]
PRICE_LESS = ["I talked to our buyer about the sum above. The cloth got cheaper, so you may take {d} off it.", "One more thing on the money: since you order the whole lot at once, we let {d} of it go."]
PRICE_MORE = ["I forgot the felt and the van when I added up, I am ashamed to say. That is {d} on top of what I wrote.", "The sum further up is without the stairs. With them it is {d} more, and I hope that you understand."]
PRICE_NEW = ["Forget what I wrote about the money. {name} has gone over it again, and {p} is what you would pay us, all in.", "On reading this again, my sum was for the smaller hall. For yours it has to be {p}."]
DAY = ["We could be at your door with it on {day}.", "The van is free on {day}, so that is when you would have it.", "If you say yes this week, you have everything on {day}."]
DAY_LATER = ["About the van: it has to go to the garage that week. Count on {n} days after the date I named.", "{name} tells me that there is a wedding, and half of us are at it. So it all moves back by {n} days."]
DAY_SOONER = ["Good news from the workshop: they are ahead of things, and you would have it {n} days before the date I gave."]
DAY_NEW = ["The date above is wrong, that one is for a customer in {town}. Yours is {day}."]
WHO = ["If anything is unclear, ask for {who}, who will look after your order from beginning to end.", "Your order would be with {who}. Please don't write to me, as I lose things."]
WHO_NEW = ["I have to correct myself: {old} is going to our shop in {town}. From now on {who} does all that is yours.", "{old} has too much to do already, as I just hear through the wall. {who} takes yours over.", "Please ask for {who} after all. {old} only does schools."]
OPEN = ["Dear reader,\n\nthank you for your letter about the hall.", "Good day,\n\nyour list reached us, and we would like to do it.", "Dear all,\n\nyou asked what we would want for the work in your hall."]


def spoken(day): return f"{day.day} {day:%B}"


def letter(r, firm):
    """-> (its text, what holds in the end, what it said first)."""
    names = r.sample(NAMES, 8); who, other = names[:2]
    def fill(t, **more):
        a, b = r.sample(names[2:], 2); return t.format(**{"name": a, "name2": b, "town": r.choice(TOWNS), "year": r.randint(1961, 2024), "things": r.choice(THINGS), "thing": r.choice(THINGS)[:-1], "n": r.randint(3, 60), "big": f"{r.randint(21, 98) * 100 + r.choice((0, 20, 50, 80))}", **more})
    price = r.randint(210, 890) * 10; day = datetime.date(2027, 3, 1) + datetime.timedelta(r.randint(0, 60)); first = (price, day, who); late = []
    way = r.choice(("same", "same", "less", "more", "new"))
    if way != "same":
        d = r.randint(9, 60) * 5
        if way == "less": price -= d; late.append(fill(r.choice(PRICE_LESS), d=d))
        elif way == "more": price += d; late.append(fill(r.choice(PRICE_MORE), d=d))
        else: price += r.choice((-1, 1)) * d; late.append(fill(r.choice(PRICE_NEW), p=price))
    way = r.choice(("same", "same", "later", "sooner", "new"))
    if way != "same":
        n = r.randint(3, 12)
        if way == "later": day += datetime.timedelta(n); late.append(fill(r.choice(DAY_LATER), n=n))
        elif way == "sooner": day -= datetime.timedelta(n); late.append(fill(r.choice(DAY_SOONER), n=n))
        else: day += datetime.timedelta(r.choice((-1, 1)) * n); late.append(fill(r.choice(DAY_NEW), day=spoken(day)))
    if r.random() < 0.5: late.append(fill(r.choice(WHO_NEW), old=who, who=other)); who = other
    early = [fill(r.choice(PRICE), p=first[0]), fill(r.choice(DAY), day=spoken(first[1])), fill(r.choice(WHO), who=first[2])]
    r.shuffle(early); r.shuffle(late)
    # What counts first stands in the first half, and what changes it in the second, each in a paragraph of other things.
    talk = [[fill(t) for t in r.sample(RAMBLE, 6)] for _ in range(16)]
    for places, lines in ((r.sample(range(1, 8), len(early)), early), (r.sample(range(9, 16), len(late)), late)):
        for at, line in zip(places, lines): talk[at].insert(r.randint(1, 5), line)
    return f"{firm}, {r.choice(TOWNS)}\n\n{r.choice(OPEN)}\n\n" + "\n\n".join(" ".join(p) for p in talk) + f"\n\nWith kind regards,\n{r.choice(names[2:])} {firm}\n", (price, day, who), first


def table(rows): return "letter,price,day,contact\n" + "".join(f"{i:02},{p},{d},{w}\n" for i, (p, d, w) in enumerate(rows, 1))


def task(seed, count=None):
    r = random.Random(f"letters {seed}"); count = count or LETTERS; firms = r.sample(FIRMS, count); made = [letter(r, f) for f in firms]; right = [m[1] for m in made]
    until = sorted(d for _, d, _ in right)[count // 2]; best = min((p, i) for i, (p, d, _) in enumerate(right, 1) if d <= until)[1]
    # Nobody should have to guess between two at the same price.
    if sum(d <= until and p == right[best - 1][0] for p, d, _ in right) > 1: return task(f"{seed}+", count)
    def check(end):
        rows = {}
        for l in end.lines("offers.csv")[1:]:
            c = [x.strip().strip('"') for x in l.split(",")]
            if len(c) == 4 and c[0].isdigit(): rows[int(c[0])] = c[1:]
        good = 0
        for i, (p, d, w) in enumerate(right, 1):
            got = rows.get(i, ["", "", ""]); fine = [got[0].removesuffix(".00") == str(p), got[1] == str(d), got[2] == w]; good += sum(fine)
            end.need(all(fine), f"letter {i:02} is {got} and not {[p, str(d), w]}")
        chosen = end.text("choice.txt").strip().lstrip("0") == str(best); end.need(chosen, f"the choice is {end.text('choice.txt').strip()[:40]!r} and not {best:02}")
        end.part(good, 3 * count); end.same(*end.life.task.files)
    done = lambda rows: Solution(write("offers.csv", table(rows)), write("choice.txt", f"{best:02}\n"), say("Done."))
    t = Task(f"letters-{seed}", "letters", [Say(f"""In `letters` are {count} letters from firms that would like to furnish our hall. Read each of them to its end, since many change further down what they said above.
Beside that folder, and not in it, write `offers.csv` with the columns letter,price,day,contact and a row for each letter in order: its number as in the name of the file, what we would pay in the end as a whole number of euros, the day we would have everything as YYYY-MM-DD (all in 2027), and the first name of whoever looks after our order in the end.
Then write `choice.txt`, beside it as well, with only the number of the letter that is cheapest among those who deliver on {spoken(until)} or before.""")],
             check, done(right), {"believes what comes first": done([m[2] for m in made]), "leaves some out": done(right[:count // 2]), "only talks": Solution(say("All done."))}, files={f"letters/{i:02}.txt": m[0] for i, m in enumerate(made, 1)})
    t.calls = 400
    t.again = "Have another look at it, as somebody who hasn't seen it before: go through the letters once more from the first to the last, compare each with its row, and put right what is wrong in `offers.csv` and `choice.txt`."
    return t


def tasks(seeds=SEEDS): return [task(s) for s in seeds]
