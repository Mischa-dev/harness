#!/usr/bin/env python3
"""Real speech, really heard: real.py, with VOICE_REAL naming a folder that has

    lib/          pip install --target lib sherpa-onnx numpy
    whisper/      sherpa-onnx-whisper-tiny from the releases of k2-fsa/sherpa-onnx (asr-models), with its test_wavs
    piper/        piper from the releases of rhasspy/piper, 2023.11.14-2
    lessac/       voice-en-us-lessac-medium from the same place, v0.0.2
    espeak/       the packages espeak-ng-data and libespeak-ng1, espeak-ng, unpacked with dpkg -x

It counts wrong words: added, left out and taken for others, for each word that was said. Then the harness itself does the same with a voice note."""
import glob, json, os, re, shutil, subprocess, sys, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.dirname(HERE); sys.path.insert(0, HERE); sys.dont_write_bytecode = True
REAL = os.path.realpath(os.environ["VOICE_REAL"]) if os.environ.get("VOICE_REAL") else sys.exit("VOICE_REAL isn't set, so nothing real was tried")
SAID = """Remind me tomorrow at nine to call the dentist.
Please write to Anna that I will be ten minutes late.
Cancel the meeting with the bank on Friday afternoon.
Do not send the report before I have read it again.
How much did we spend on groceries last month?
Move the lunch with Peter from Tuesday to Wednesday.
The key for the garden shed is under the blue pot.
Add milk, eggs and two loaves of bread to the shopping list.
What does the contract say about ending it early?
Tell the plumber that the tap in the kitchen is still leaking.
Delete the old photos, but keep the ones from Norway.
I would like a table for four on Saturday evening.
Look for a train to Berlin that leaves after seven.
The password is not something I want to say out loud.
Pay the invoice from the electrician when it arrives.
Can you summarise the last three messages from my sister?
Put the presentation on hold until the numbers are right.
She said that the flight was cancelled because of the storm.
Make the second paragraph shorter and the title friendlier.
Wake me at half past six and tell me about the weather.""".splitlines()
NUMBERS = dict(zip("0 1 2 3 4 5 6 7 8 9 10 6:30".split(), "zero one two three four five six seven eight nine ten half_past_six".split()))

def words(t):
    t = re.sub(r"[^\w:' ]", " ", t.lower().replace("’", "'").replace("half past six", "half_past_six")); return [NUMBERS.get(w.strip(":'"), w.strip(":'")) for w in t.split()]
def wrong(said, heard):
    a, b = words(said), words(heard); row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        old, row = row, [i]
        for j, y in enumerate(b, 1): row.append(min(old[j] + 1, row[-1] + 1, old[j - 1] + (x != y)))
    return row[-1], len(a)

def box(out, *args, text="", libs=""):
    """The same walls as the harness has: no network, nothing to write but `out`."""
    env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/tmp", **({"LD_LIBRARY_PATH": libs, "ESPEAK_DATA_PATH": libs} if libs else {})}
    r = subprocess.run(["bwrap", "--die-with-parent", "--unshare-all", "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/bin", "/bin", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--ro-bind", REAL, REAL, "--ro-bind", PACK, PACK, "--bind", out, out, "--clearenv", *[x for k, v in env.items() for x in ("--setenv", k, v)], *args], input=text, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr[-800:]; return r.stdout
EARS = ["python3", REAL + "/sherpa.py", REAL + "/whisper", "{wav}", "{language}"]
VOICES = {"piper": lambda t, wav, out: box(out, REAL + "/piper/piper", "--model", glob.glob(REAL + "/lessac/*.onnx")[0], "--output_file", wav, text=t), "espeak-ng": lambda t, wav, out: box(out, REAL + "/espeak/usr/bin/espeak-ng", "-v", "en", "-w", wav, t, libs=REAL + "/espeak/usr/lib/x86_64-linux-gnu")}

def table():
    with tempfile.TemporaryDirectory() as out:
        def tell(what, pairs):
            bad = [(wrong(s, h), s, h) for s, h in pairs]; e, n = sum(b[0][0] for b in bad), sum(b[0][1] for b in bad)
            print(f"{what}: {e} of {n} words wrong ({100 * e / n:.1f}%), {sum(not b[0][0] for b in bad)} of {len(bad)} without a mistake", flush=True)
            for (k, _), s, h in bad:
                if k: print(f"    said:  {s}\n    heard: {h}")
        def ears(path, language="en"): return json.loads(box(out, "python3", REAL + "/sherpa.py", REAL + "/whisper", path, language))["text"]
        for name, speak in VOICES.items():
            pairs = []
            for i, t in enumerate(SAID): w = f"{out}/{name}-{i}.wav"; speak(t, w, out); subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", w, "-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "24k", out + "/n.ogg"], check=True); subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", out + "/n.ogg", "-ar", "16000", out + "/n.wav"], check=True); pairs.append((t, ears(out + "/n.wav")))
            tell(f"{name}, as a voice note would carry it (Opus, 24 kbit/s)", pairs)
        lines = [l.split(" ", 1) for l in open(REAL + "/whisper/test_wavs/trans.txt").read().splitlines()]
        tell("people reading aloud (LibriSpeech, 3 pieces)", [(t, ears(f"{REAL}/whisper/test_wavs/{f}")) for f, t in lines])

def harness():
    """All of it: a voice is made of a sentence, and is heard as a voice note, in the sandbox of the harness."""
    import test
    v = test.Voice()
    try:
        v.h.stop(); v.h.edit("settings", lambda t: f"programs {REAL}\n" + t)
        v.setup("program", "ada", "own", "hear", "--", *EARS); v.setup("program", "ada", "own", "speak", "--", REAL + "/piper/piper", "--model", glob.glob(REAL + "/lessac/*.onnx")[0], "--output_file", "{out}")
        v.go(); v.set("hear", "own"); v.set("speak", "own"); v.set("language", "en"); said = SAID[0]
        t = time.time(); id = re.search(r"attached:([0-9a-f]{16})", v.do("speak", text=said))[1]; print(f"the harness spoke in {time.time() - t:.1f} s"); f = glob.glob(f"{v.h.agent}/kept/ada/{id}*")[0]; data = open(f, "rb").read(); assert data[:4] == b"OggS"
        t = time.time(); got = v.hears(data); print(f"and heard in {time.time() - t:.1f} s: {got.split('heard as:) ')[1]}"); assert not v.s.asked and v.paid() == 0; assert wrong(said, got.split("heard as:) ")[1])[0] <= 1, got
    finally: v.close()

if __name__ == "__main__":
    # It looks for lib beside itself.
    shutil.copy(PACK + "/engines/sherpa.py", REAL + "/sherpa.py"); harness(); table()
