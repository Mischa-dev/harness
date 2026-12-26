"""Any program of the owner's, on this machine and without a network: whisper.cpp, Piper, espeak-ng or one of your own.

    {"kind": "command", "hear": {"run": ["whisper-cli", "-m", "/opt/speech/base.bin", "-nt", "-np", "-l", "{language}", "-f", "{wav}"]}}
    {"kind": "command", "speak": {"run": ["piper", "--model", "/opt/speech/voice.onnx", "--output_file", "{out}"]}}

`run` is the program and what it is given, never a line for a shell. {wav} is the recording as WAV with 16,000 numbers a second,
{language} is what the owner set or "auto", and {out} is where a voice goes. The text to speak stands on its input. What is heard
is what it prints: words, or {"text": ..., "language": ...}."""
import json, os, subprocess
from kit import Trouble

def run(options, places, text=""):
    line = [places.get(w, w) for w in options["run"]]
    try: r = subprocess.run(line, input=text.encode(), capture_output=True, timeout=float(options.get("seconds", 300)), cwd="/tmp")
    except subprocess.TimeoutExpired: raise Trouble("it took too long") from None
    except OSError as e: raise Trouble(f"`{line[0]}` can't be started: {e.strerror}. A program outside of /usr needs a `programs` line in the main settings") from None
    if r.returncode: print(r.stderr.decode("utf-8", "replace")[-2000:]); raise Trouble(f"`{line[0]}` failed with {r.returncode}. `harness part log media` has what it said")
    return r.stdout

def hear(job):
    said = run(job.options, {"{wav}": job.sound.path or job.no_wav(), "{language}": job.language or "auto"}).decode("utf-8", "replace").strip()
    try: got = json.loads(said) if said.startswith("{") else None
    except ValueError: got = None
    return got if isinstance(got, dict) and isinstance(got.get("text"), str) else {"text": said}

def speak(job):
    out = f"{job.room}/voice.wav"; said = run(job.options, {"{out}": out, "{language}": job.language or "auto"}, job.text)
    return open(out, "rb").read() if os.path.exists(out) else said
