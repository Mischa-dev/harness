#!/usr/bin/env python3
"""What sound.py knows of a recording, with ffmpeg and without: test_sound.py. And the forms of services/openai.py."""
import os, random, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); sys.dont_write_bytecode = True; sys.path[:0] = [HERE, HERE + "/../media", HERE + "/../media/services", HERE + "/../../../sdk/python"]
import sound, standins, openai
from standins import ffmpeg, note, talk, wav

def made(data, media, most=600):
    t = tempfile.TemporaryDirectory(); s = sound.Sound(data, media, t.name, most); s.t = t; return s
def fails(data, media, words):
    try: made(data, media)
    except sound.Unheard as e: assert words in str(e), e; return
    assert False, "it was taken"

for bare in (False, True):
    real, sound.has_ffmpeg = sound.has_ffmpeg, (lambda: False) if bare else sound.has_ffmpeg
    for seconds in (1, 7.3, 61):
        s = made(note(seconds), "audio/ogg"); assert abs(s.seconds - seconds) < 0.1 and s.whole, (bare, seconds, s.seconds)
        s = made(wav(talk(seconds)), "audio/wav"); assert abs(s.seconds - seconds) < 0.01 and s.is_speech()
    assert not made(note(9), "audio/ogg", 5).whole and made(note(9), "audio/ogg", 10).whole
    for junk in (b"OggS" + b"\0" * 500, b"OggS" + random.Random(1).randbytes(5000), note(3)[:60]): fails(junk, "audio/ogg", "recording" if not bare else "ffmpeg")
    fails(b"RIFF\0\0\0\0WAVEfmt ", "audio/wav", "recording" if not bare else "ffmpeg")
    sound.has_ffmpeg = real

# Two hours take no more work than ten minutes: it stops there.
long = ffmpeg(["-c:a", "libopus", "-b:a", "6k"], wav(talk(60)))
with tempfile.TemporaryDirectory() as t:
    open(t + "/one.ogg", "wb").write(long)
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-stream_loop", "119", "-i", t + "/one.ogg", "-c:a", "copy", t + "/two.ogg"], check=True); hours = open(t + "/two.ogg", "rb").read()
assert not made(hours, "audio/ogg").whole
# One that says it is short and isn't doesn't get past, with ffmpeg or without.
lie = bytearray(note(30)); at = lie.rfind(b"OggS"); lie[at + 6:at + 14] = (48_000).to_bytes(8, "little"); real = sound.has_ffmpeg
for bare in (False, True):
    sound.has_ffmpeg = (lambda: False) if bare else real
    try: got = made(bytes(lie), "audio/ogg").seconds
    except sound.Unheard: got = 99
    assert got > 20, (bare, got)
sound.has_ffmpeg = real

quiet = {"digital silence": ["-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "5"], "a hiss": ["-f", "lavfi", "-i", "anoisesrc=a=0.02:r=16000", "-t", "5"], "a loud hiss": ["-f", "lavfi", "-i", "anoisesrc=a=0.3:r=16000", "-t", "5"],
         "a hum": ["-f", "lavfi", "-i", "sine=f=100:r=16000", "-t", "5"], "a faint hum": ["-f", "lavfi", "-i", "sine=f=50:r=16000", "-af", "volume=0.01", "-t", "5"]}
for what, args in quiet.items(): assert made(ffmpeg([*args, "-ac", "1"], end="wav"), "audio/wav").is_speech() is False, what
assert made(wav(talk(3, loud=0.02)), "audio/wav").is_speech(), "a low voice"
# A playlist, whatever it calls itself, opens nothing.
fails(b"#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n", "audio/mpeg", "recording"); fails(b"ffconcat version 1.0\nfile /etc/passwd\n", "audio/ogg", "recording")

body, kind = openai.form([("model", "m")], [("file", "recording.ogg", "audio/ogg", b"\r\n--x\r\n")]); assert dict(standins.Service.form(None, body, kind)) == {"model": "m", "file": ("recording.ogg", "audio/ogg", b"\r\n--x\r\n")}
for media in ("mp3", "flac", "wav"): assert sound.for_telephone(ffmpeg([], wav(talk(1)), media), tempfile.mkdtemp())[:4] == b"OggS"
print("ok")
