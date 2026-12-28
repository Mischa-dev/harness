"""Voice notes, speech and pictures, through whichever service the owner chose. README.md of the pack has the settings."""
import base64, hashlib, importlib, json, math, os, re, sys, traceback
sys.path[:0] = [os.path.dirname(os.path.abspath(__file__)), os.path.join(os.path.dirname(os.path.abspath(__file__)), "services")]
from harness_part import Failed, command, on, part, serve, tool
import sound
from kit import Job, Trouble

SERVICES = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "services.json")))
KINDS = ("hear", "speak", "draw")
UNIT = {"hear": "a minute", "speak": "a character", "draw": "a picture"}
CODE = {k: importlib.import_module(k) for k in sorted({s["kind"] for s in SERVICES.values()}) if re.fullmatch(r"[a-z][a-z0-9_]*", k)}

def place(url):
    scheme, _, rest = url.partition("://"); host = rest.split("/")[0]
    return host if scheme == "https" else f"http://{host}"

away = [s for s in SERVICES.values() if "url" in s]
part(about="Hears voice notes, speaks and makes pictures", needs={
    "voice": True, "files": True, "beside": True, "reach": sorted({f"hear {place(s['url'])}" for s in away}), "secrets": sorted({s["key"] for s in away})})

HEARD, UNHEARD, LONG = "Heard as: “", "I couldn't hear your voice note: ", 4_000
NOTE = re.compile(r'^\[.*a recording \((audio/[a-z0-9]+), [^()]*spoken to you\)\. To read it: look\(path: "attached:([0-9a-f]{8,64})"\)\]$', re.M)

def setting(host, name, other): return host.config.get(name, other)
def money(n): return "$" + (f"{n:.6f}".rstrip("0") if n < 0.01 else f"{n:.2f}")
def length(s): return f"{round(s)} s" if s < 90 else f"{round(s / 60)} min"
def most_minutes(host): return max(0.1, min(25.0, float(setting(host, "most_minutes", 10))))
def ask_above(host): return float(setting(host, "ask_above", 0.10))

class Chosen:
    """The service that is there for one thing, and what it costs."""
    def __init__(self, host, kind):
        self.name = str(setting(host, kind, "") or next((n for n, s in SERVICES.items() if kind in s), "")); self.kind = kind
        if self.name == "off" or not self.name: raise Trouble(f"nothing is set up to {kind}")
        s = SERVICES.get(self.name)
        if not s or kind not in s: raise Trouble(f"there is no service `{self.name}` that can {kind}. There is {', '.join(n for n, x in SERVICES.items() if kind in x) or 'none'}")
        self.service, self.options = s, s[kind]; self.code = CODE[s["kind"]]
        self.price = setting(host, f"price_{kind}", self.options.get("price")) if "url" in s else 0
        # A service elsewhere without a price could take any amount, and nobody would know.
        if isinstance(self.price, bool) or not isinstance(self.price, (int, float)) or not 0 <= self.price < 1000: raise Trouble(f"`{self.name}` has no price. Say what {UNIT[kind]} costs in dollars: harness part set media price_{kind} 0.006")
    def cost(self, n): return math.ceil(n * self.price * 1_000_000 - 1e-6) / 1_000_000
    def run(self, host, cost, **what):
        """Does it, and settles what it cost. Answers with what came of it and the job."""
        job = Job(host, self.service, self.options, cost, **what); count(host, self.kind, cost)
        try:
            got = getattr(self.code, self.kind)(job)
            if self.kind == "hear" and not (isinstance(got, dict) and isinstance(got.get("text"), str)): raise ValueError("`hear` gives {\"text\": ...}")
        except Trouble: raise
        except (Failed, sound.Unheard): job.paid = 0; raise
        except Exception: traceback.print_exc(); raise Trouble(f"`{self.name}` broke. `harness part log media` has more", job.paid > 0) from None
        else:
            if self.kind == "hear" and job.paid and isinstance(got.get("seconds"), (int, float)) and got["seconds"] >= 0: job.paid = min(cost, self.cost(got["seconds"] / 60))
            if job.paid: host.paid(job.paid)
            return got, job
        finally:
            # What is kept after the answer of a stranger's service would count as its words. So there the most stays.
            if self.kind == "hear": count(host, self.kind, job.paid - cost)

def day(host): me = host.look("me"); return (host.now() + me["offset"] * 60_000) // 86_400_000

def count(host, kind, cost):
    """For /media, and only for what the owner said and asked for. What counts for the limit is in the agent itself."""
    if not cost or not host.own: return
    old = host.get("spent") or {}; today = day(host)
    if old.get("day") != today: old = {"day": today}
    old[kind] = max(0, round(old.get(kind, 0) + cost, 6)); host.set("spent", old)

def hear(host, id, language="", paid_ok=True):
    """What is said in a recording: its text, seconds, whether the sender said it themselves, and what it cost."""
    f = host.file(id); host.own = f["spoken"]; chosen = Chosen(host, "hear"); most = most_minutes(host) * 60
    if not f["type"].startswith("audio/"): raise Trouble("it isn't a recording")
    data = base64.b64decode(f["data"])
    with sound.room() as where:
        s = sound.Sound(data, f["type"], where, most)
        if not s.whole: raise Trouble(f"it is longer than {length(most)}. `harness part set media most_minutes` allows more, up to 25")
        # They count whole seconds, and the packing adds a few thousandths.
        cost = chosen.cost(max(math.ceil(s.seconds + 0.05), chosen.options.get("least", 0)) / 60)
        if s.seconds < 0.2 or s.is_speech() is False: raise Trouble("nobody speaks in it")
        if not paid_ok and cost > ask_above(host): raise Trouble(f"it can cost {money(cost)}, and above {money(ask_above(host))} you are asked first. Tell me to transcribe {id}, and you will be")
        mark = "begun " + hashlib.sha256(data).hexdigest()[:16]; before = host.own and host.get(mark)
        wanted = str(setting(host, "language", "")).split(); language = language or (wanted[0] if len(wanted) == 1 else "")
        if not all(re.fullmatch(r"[A-Za-z]{2,3}(-[A-Za-z]{2,4})?", l) for l in [*wanted, *filter(None, [language])]): raise Trouble("a language is written like `en`")
        got, job = chosen.run(host, cost, room=where, mark=mark if cost else "", sound=s, came=(f["type"], data), language=language, languages=wanted)
    text = " ".join(str(got["text"]).split()); spoken = str(got.get("language") or "").lower()
    if not re.search(r"\w", re.sub(r"\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|<[^>]*>", "", text)): raise Trouble("nobody speaks in it", job.paid > 0)
    words = text.lower().split()
    if len(words) > 24 and len(set(words)) < len(words) / 8: raise Trouble("what was heard says the same over and over, so it is most likely made up", job.paid > 0)
    if wanted and spoken and not any(spoken == w or NAMES.get(spoken) == w for w in map(str.lower, wanted)): raise Trouble(f"it sounds like another language ({spoken if len(spoken) < 20 else '?'}) than {' or '.join(wanted)}, so what was heard is most likely wrong", job.paid > 0)
    return text, s.seconds, f["spoken"], job.paid, bool(before)

# Whisper's longer answers name the language in full.
NAMES = {"english": "en", "german": "de", "french": "fr", "spanish": "es", "dutch": "nl", "italian": "it", "portuguese": "pt", "polish": "pl", "russian": "ru", "japanese": "ja", "chinese": "zh", "korean": "ko", "turkish": "tr",
         "arabic": "ar", "hindi": "hi", "swedish": "sv", "danish": "da", "norwegian": "no", "finnish": "fi", "czech": "cs", "greek": "el", "hebrew": "he", "hungarian": "hu", "ukrainian": "uk", "romanian": "ro", "catalan": "ca", "vietnamese": "vi", "indonesian": "id"}

def why_not(e): return str(e) + (". It may have cost all the same" if getattr(e, "paid", False) else "")

@on("arrive")
def arrive(m, host):
    if m["trust"] == "outside" or (m["trust"] != "owner" and setting(host, "hears", "known") == "owner") or setting(host, "hear", "") == "off": return None
    told, heard = [], []
    def note(found):
        id = "attached:" + found[2]
        # Anybody can type such a line. Only what really came with this message is said by whoever wrote it.
        if id not in m.get("files", []): return found[0]
        try: text, seconds, own, _, before = hear(host, id, paid_ok=False)
        except (Trouble, sound.Unheard, Failed) as e:
            if not host.own: return found[0]
            told.append(UNHEARD + why_not(e) + "."); return f"(voice note {id} that couldn't be heard: {why_not(e)})"
        if not own: return found[0]
        heard.append(text); told.append(f"{HEARD}{text[:1_500]}{'…' if len(text) > 1_500 else ''}”" + (" (An earlier try was cut off, and may have been paid for as well.)" if before else ""))
        return f"(voice note {id}, {length(seconds)}, heard as:) {text}"
    host.own = True; text = NOTE.sub(note, m["text"])
    if not told: return None
    if heard: host.set("heard", {"words": " ".join(heard)[:1_500], "to": m["to"] or "owner", "from": m["from"]})
    return {"text": text, **({"tell": "\n".join(told)} if setting(host, "echo", True) or not heard else {})}

@on("turn")
def turn(t, host):
    # It rests on what was written once the owner writes, or whoever spoke. Anybody else, a call that got its yes or a worker that is done takes nothing back.
    h = host.get("heard")
    if h and ", heard as:) " not in t["text"] and any(f == h.get("from") or f.startswith("Your owner") for f in t["from"]): host.remove("heard")

@on("call")
def guard(c, host):
    level = setting(host, "asks", "outside")
    if level == "nothing" or c["name"] in ("transcribe", "picture", "speak"): return None
    if not (c["acts"] or c["name"] == "forget" or level == "everything" and c["name"] in ("write", "edit", "move", "run", "git", "delegate", "remind", "wait_for", "cancel")): return None
    h = host.get("heard")
    # Whoever spoke gets their answer.
    if h and c["name"] == "say" and c["args"].get("to") == h["to"]: return None
    return {"ask": f"it rests on what was only heard in a voice note: “{h['words']}”"} if h else None

def plain(text):
    """Words to be spoken: without signs that only mean something to the eye."""
    text = re.sub(r"```.*?(```|\Z)", " ", text, flags=re.S); text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    return " ".join(re.sub(r"[*_`#>|]+|^\s*[-•]\s+", " ", re.sub(r"https?://\S+", " ", text), flags=re.M).split())

def voice(host, text, chosen, mark=""):
    cost = chosen.cost(len(text))
    with sound.room() as where:
        got, job = chosen.run(host, cost, room=where, text=text, mark=mark if cost else "", language=(str(setting(host, "language", "")).split() or [""])[0])
        if not isinstance(got, bytes) or len(got) < 100: raise Trouble("no recording came of it", job.paid > 0)
        out = sound.for_telephone(got, where)
    if out[:4] not in (b"OggS", b"RIFF", b"fLaC") and out[:3] != b"ID3" and out[0] != 0xFF: raise Trouble("what came isn't a recording", job.paid > 0)
    return host.give(base64.b64encode(out).decode()), job.paid

@on("result")
def result(r, host):
    when = setting(host, "answers", "never")
    if r["name"] != "say" or when == "never" or not r["text"].startswith("Sent."): return None
    to, words = str(r["args"].get("to", "")), str(r["args"].get("text", ""))
    if to.startswith(("agent:", "worker:")) or words.startswith((HEARD, UNHEARD)): return None
    if when != "always" and not host.get("heard"): return None
    host.own = True; text = plain(words)
    if not re.search(r"\w", text) or len(text) > int(setting(host, "most_characters", 800)): return None
    mark = "spoke " + hashlib.sha256(f"{to} {words}".encode()).hexdigest()[:16]
    if host.get(mark): host.remove(mark); return None   # It was cut off here before. The words are there, and that is enough.
    try:
        chosen = Chosen(host, "speak")
        if chosen.cost(len(text)) <= ask_above(host): host.beside(voice(host, text, chosen, mark)[0])
    except (Trouble, sound.Unheard, Failed) as e: print("no voice beside an answer:", why_not(e))

def asks_for(kind, most):
    """A yes for what can cost more than the owner lets go by. In pieces, since the agent reads it too."""
    def ask(input, host):
        host.own = False
        try: chosen = Chosen(host, kind); cost = chosen.cost(most(input, host))
        except (Trouble, sound.Unheard, Failed): return None   # It says so when it runs.
        return ["it can cost up to ", money(cost), " at ", chosen.name] if cost > ask_above(host) else None
    return ask

@tool("transcribe", "Writes down what is said in a recording that somebody sent. A long text is kept as a file.", {"path": "string attached:ID", "language?": "string two letters, if you know it"},
      ask=asks_for("hear", lambda input, host: most_minutes(host)))
def transcribe(input, host):
    host.own = False
    text, seconds, own, cost, _ = hear(host, input["path"], input.get("language", ""))
    if len(text) <= LONG: return text if own else {"what is said there": text}
    return {"file": host.give(base64.b64encode(text.encode()).decode()), "seconds": round(seconds), "characters": len(text)}

@tool("speak", "Makes a recording of a text. Send it with send_file.", {"text": "string"}, ask=asks_for("speak", lambda input, host: len(plain(input["text"]))))
def speak(input, host):
    host.own = True; text = plain(input["text"])
    if not re.search(r"\w", text): raise Trouble("there is nothing to say")
    if len(text) > 4_000: raise Trouble("that is more than 4000 characters. Make several")
    id, cost = voice(host, text, Chosen(host, "speak")); return {"file": id}

if any("draw" in s for s in SERVICES.values()):
    @tool("picture", "Makes a picture, or changes ones you were sent. Send it with send_file. It costs.", {"text": "string what it shows, or what to change", "from?": "string[] attached:ID", "size?": "string such as 1024x1024"},
          ask=asks_for("draw", lambda input, host: 1))
    def picture(input, host):
        host.own = True; chosen = Chosen(host, "draw"); pictures = []
        if not re.fullmatch(r"(\d{2,4}x\d{2,4}|auto)?", input.get("size", "")): raise Trouble("a size is written like 1024x1024")
        for id in input.get("from", [])[:4]:
            f = host.file(id); host.own = False
            if f["type"] not in ("image/png", "image/jpeg", "image/webp"): raise Trouble("only PNG, JPEG and WebP can be changed")
            pictures.append((f["type"], base64.b64decode(f["data"])))
        with sound.room() as where: got, job = chosen.run(host, chosen.cost(1), room=where, text=input["text"], size=input.get("size", ""), pictures=pictures)
        if not isinstance(got, bytes) or not got.startswith((b"\x89PNG\r\n", b"\xff\xd8\xff", b"RIFF")): raise Trouble("what came isn't a picture", job.paid > 0)
        return {"file": host.give(base64.b64encode(got).decode())}

@command("media", "What hears, speaks and draws here, and what it cost today")
def media(words, host):
    out = []
    for kind in KINDS:
        try: c = Chosen(host, kind); out.append(f"{kind}: {c.name}, " + ("on this machine, for nothing" if "url" not in c.service else f"at {place(c.service['url'])}, ${c.price:.10f}".rstrip("0") + f" {UNIT[kind]}"))
        except Trouble as e: out.append(f"{kind}: {e}")
    others = {k: [n for n, s in SERVICES.items() if k in s] for k in KINDS}
    out += [f"To change that: harness part set media {k} NAME, where NAME is {', '.join(n)} or off" for k, n in others.items() if len(n) > 1]
    spent = host.get("spent") or {}; spent = spent if spent.get("day") == day(host) else {}
    out.append("Today: " + (", ".join(f"{k} {money(spent[k])}" for k in KINDS if spent.get(k)) or "nothing was paid") + ". What was sent by others, or changed, isn't in here. `harness usage` has it all")
    out.append(f"Voice answers: {setting(host, 'answers', 'never')}. Asks above {money(ask_above(host))}, hears up to {most_minutes(host):g} minutes." + ("" if sound.has_ffmpeg() else " There is no ffmpeg, so only Ogg and WAV can be heard, and silence isn't noticed."))
    return "\n".join(out)

serve()
