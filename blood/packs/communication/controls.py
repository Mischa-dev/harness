#!/usr/bin/env python3
"""Do the tests notice when a guard is gone? Each line breaks one in a copy, and the test beside it has to fail: controls.py [WORDS]

It is about what costs money, comes from outside or could be forged: WhatsApp, texts and Google Chat."""
import concurrent.futures, os, pathlib, shutil, subprocess, sys, tempfile
HERE = pathlib.Path(__file__).resolve().parent; TOP = HERE.parents[1]
W, S, G, O = "whatsapp.py", "sms.py", "googlechat.py", "outside.py"
BREAKS = [
    ("what nobody signed is heard", W, 'if not signed(raw, self._file("secret").encode(), headers.get("x-hub-signature-256", "")): return self.unsigned()', "", "whatsapp only hears"),
    ("the signature is taken over what was read, and not over the bytes", O, "hmac.new(secret, raw, hashlib.sha256)", "hmac.new(secret, __import__('json').dumps(__import__('json').loads(raw)).encode(), hashlib.sha256)", "whatsapp only hears"),
    ("anybody can confirm the address", W, 'or not hmac.compare_digest(q.get("hub.verify_token", "").encode(), self._file("verify").encode())', "", "whatsapp only hears"),
    ("what is for another number is heard", W, 'if str((v.get("metadata") or {}).get("phone_number_id")) == self.here.setting("phone")', "", "whatsapp only hears"),
    ("the 24 hours begin when it comes, and not when it was written", W, 'min(int(m["timestamp"]), int(time.time()))\n        if', 'int(time.time())\n        if', "whatsapp after 24"),
    ("what Meta refuses as too late is lost", W, 'if e.code == "131047": self.is_over(to); return self.hold(to, id, text, code)\n', "", "whatsapp after 24"),
    ("what Meta only later says was too late is lost", W, 'if late and one.get("text")', "if False", "whatsapp after 24"),
    ("two that ask at once both ask", W, 'with self.notes.turn:                            # Two answers can be held at the same moment.', "if True:", "whatsapp asks once"),
    ("whole numbers are in the log", O, "say(masked(str(what)))", "say(str(what))", "whatsapp after 24"),
    ("an event from long ago counts again", W, ' or at <= self.notes.get("floor", 0)', "", "whatsapp the same event"),
    ("it is sent again without a word", O, "doubt = ref is None", "doubt = False", "whatsapp when nobody knows"),
    ("nobody waits for Meta to say that it is there", W, 'if time.time() < max(was["at"], self.began) + self.patience: raise', "if False: raise", "whatsapp when nobody knows"),
    ("a number that somebody else has now is still them", W, "if had and had != id:", "if False:", "whatsapp people without"),
    ("a group counts as private", W, 'if m.get("group_id") or m.get("recipient_type") == "group":', "if False:", "whatsapp people without"),
    ("a voice note that was passed on counts as theirs", W, ' and not (m.get("context") or {}).get("forwarded")', "", "whatsapp a voice note"),
    ("the key goes to wherever a file is said to be", W, "if (at.scheme, at.netloc) != (there.scheme, there.netloc):", "if False:", "whatsapp a voice note"),
    ("a day has no limit", O, 'or p["count"] + count <= most', "or True", "a limit for each day"),
    ("the limit is forgotten when it starts again", O, 'if p.get("day") != day:', "if p.get('run') != id(self): p['run'] = id(self);", "a limit for each day"),
    ("a text is sent again without looking", S, '        left = was["at"] + self.settle - time.time()\n', '        return ""\n', "sms what can go wrong"),
    ("an older text with the same words is taken for the new one", S, 'and m["sid"] not in known ', "", "sms what can go wrong"),
    ("only one page is read", S, 'got.get("next_page_uri"), None', "None, None", "sms what can go wrong"),
    ("STOP is a word like any other", S, "if word in ENDS:", "if False:", "sms what can go wrong"),
    ("one odd letter costs nothing more", S, "160 if old else 70", "160", "sms what is on the bill"),
    ("a picture is there for ever", S, 'if f["until"] < time.time():', "if False:", "sms a picture"),
    ("somebody of another company is a colleague", G, 'outside=not by.get("domainId") or by["domainId"] != self.notes.get("domain")', "outside=False", "google who is"),
    ("she can ring everybody's phone", G, 'return re.sub(r"<(?=\\s*users/)", "<\\u200b", text)', "return text", "google who is"),
    ("bots are heard", G, 'or by.get("type") != "HUMAN"', "", "google who is"),
    ("a token that ended early isn't noticed", G, "if status == 401: self.until = 0", "pass", "google who is"),
    ("a list of people that is only begun counts", "gateway.py", '(whole(self.file, 0) or "")', "open(self.file).read()", "being saved"),
    ("the same message twice is two", G, 'query = {"requestId": one, "messageId": f"client-{one}"}', "query = {}", "bad day"),
]

def one(b):
    what, file, old, new, test = b
    with tempfile.TemporaryDirectory(prefix="communication-control-") as d:
        at = pathlib.Path(d) / "packs/communication"; shutil.copytree(HERE, at, ignore=shutil.ignore_patterns("__pycache__", "test*", "controls.py")); os.symlink(TOP / "sdk", f"{d}/sdk")
        text = (at / file).read_text(); assert text.count(old) == 1, (what, text.count(old)); (at / file).write_text(text.replace(old, new)); compile(text.replace(old, new), file, "exec")
        # What the tests bring in themselves has to be the broken one, too.
        out = subprocess.run([sys.executable, HERE / "test.py", *test.split()], env={**os.environ, "COMMUNICATION_PACK": str(at), "ONLY": "googlechat" if file == G else "sms" if file == S else "whatsapp", "PYTHONDONTWRITEBYTECODE": "1"}, capture_output=True, text=True, timeout=400)
        return what, "FAIL " in out.stdout + out.stderr and "0 of 1 passed" in out.stdout + out.stderr and "Error" in out.stdout + out.stderr, (out.stdout + out.stderr)[-600:]

if __name__ == "__main__":
    some = [b for b in BREAKS if all(w in b[0] for w in sys.argv[1:])]; bad = 0
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        for what, seen, out in pool.map(one, some): bad += not seen; print("noticed    " if seen else "NOT NOTICED", what, "" if seen else out, flush=True)
    if not some: print("No test has these words in its name.")
    sys.exit(bool(bad) or not some)
