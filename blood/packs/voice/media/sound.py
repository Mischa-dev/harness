"""What a recording is, how long it is and whether anybody speaks in it. The programs are the owner's ffmpeg, if it is there."""
import array, math, os, shutil, struct, subprocess, tempfile
from harness_part import Failed

RATE = 16_000
# What a file's own first bytes said it is, and the one reader that may open it. So a playlist that calls itself music opens nothing.
READERS = {"audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/flac": "flac", "audio/mp4": "mov"}

class Unheard(Failed):
    """Why a recording can't be used, in words for people."""

def room(): return tempfile.TemporaryDirectory(prefix="m", dir="/tmp")
def has_ffmpeg(): return shutil.which("ffmpeg") is not None

def ffmpeg(*args, seconds=300):
    try: r = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-v", "error", "-protocol_whitelist", "file", *args], stdin=subprocess.DEVNULL, capture_output=True, timeout=seconds)
    except subprocess.TimeoutExpired: raise Unheard("ffmpeg took too long over it") from None
    return r.returncode == 0, r.stderr.decode("utf-8", "replace")

class Sound:
    """A recording as 16,000 numbers a second, in one channel. `whole` is false if it goes on after `most` seconds."""
    def __init__(self, data, media, where, most):
        self.path = f"{where}/heard.wav"; self.whole = True; self.exact = True; self.samples = None
        if has_ffmpeg() and media in READERS:
            raw = f"{where}/came"; open(raw, "wb").write(data)
            ok, _ = ffmpeg("-f", READERS[media], "-i", f"file:{raw}", "-map", "0:a:0", "-vn", "-sn", "-dn", "-t", str(most + 1), "-ac", "1", "-ar", str(RATE), "-c:a", "pcm_s16le", "-f", "wav", "-y", f"file:{self.path}")
            os.remove(raw)
            if not os.path.exists(self.path) or os.path.getsize(self.path) < 100: raise Unheard("it isn't a recording that can be opened")
            self.samples = samples(open(self.path, "rb").read()); self.seconds = len(self.samples) / RATE
        elif media == "audio/wav" and (found := samples(data, True)):
            self.samples, rate = found; self.seconds = len(self.samples) / rate; self.exact = rate == RATE
            open(self.path, "wb").write(data)
        elif media == "audio/ogg" and (n := ogg_seconds(data)): self.seconds = n; self.path = None
        else: raise Unheard("without ffmpeg only Ogg and plain WAV recordings can be measured, and this is neither")
        if self.seconds > most: self.whole = False

    def is_speech(self):
        """Whether anybody may be speaking: it gets loud and quiet again, as talk does. A hum or the noise of a room doesn't.
        `None` if nobody can tell, as that takes ffmpeg."""
        if self.samples is None: return None
        step = RATE // 33; loud = []
        for i in range(0, len(self.samples) - step, step):
            piece = self.samples[i:i + step:3]
            loud.append(10 * math.log10(sum(map(int.__mul__, piece, piece)) / len(piece) / 32768 ** 2 + 1e-10))
        if not loud: return False
        high = sorted(loud); floor, top = high[len(high) // 10], high[-max(1, len(high) // 50)]
        return top > -50 and top - floor > 8 and sum(l > -50 and l > top - 20 for l in loud) >= 6

    def packed(self, where):
        """The same for the way: exactly what was measured, so nobody can be made to pay for more than that."""
        if not has_ffmpeg(): return None
        out = f"{where}/way.ogg"
        ok, _ = ffmpeg("-f", "wav", "-i", f"file:{self.path}", "-c:a", "libopus", "-b:a", "24k", "-application", "voip", "-f", "ogg", "-y", f"file:{out}")
        if ok: return open(out, "rb").read(), "audio/ogg", "ogg"
        out = f"{where}/way.flac"
        ok, _ = ffmpeg("-f", "wav", "-i", f"file:{self.path}", "-c:a", "flac", "-f", "flac", "-y", f"file:{out}")
        return (open(out, "rb").read(), "audio/flac", "flac") if ok else None

def samples(data, any_rate=False):
    """The numbers of a plain WAV file with one channel, or nothing if it isn't one."""
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE": return None
    at, rate = 12, 0
    while at + 8 <= len(data):
        name, size = data[at:at + 4], struct.unpack("<I", data[at + 4:at + 8])[0]; body = data[at + 8:at + 8 + size]
        if name == b"fmt " and len(body) >= 16:
            kind, channels, rate, _, _, bits = struct.unpack("<HHIIHH", body[:16])
            if kind not in (1, 0xFFFE) or channels != 1 or bits != 16 or rate < 4_000: return None
        if name == b"data" and rate:
            out = array.array("h"); out.frombytes(body[:len(body) // 2 * 2]); return (out, rate) if any_rate else out
        at += 8 + size + size % 2
    return None

def ogg_seconds(data):
    """How long an Opus recording is, from its pages. Whoever made it may lie there, but a page can't hold more than two
    minutes, so it isn't believed when it says less than its packets do."""
    if data[28:36] != b"OpusHead": return None
    at, last, pages, packets = 0, 0, 0, 0
    while (at := data.find(b"OggS", at)) >= 0 and at + 27 <= len(data):
        n = data[at + 26]; table = data[at + 27:at + 27 + n]; body = at + 27 + n; pages += 1
        grain = struct.unpack("<q", data[at + 6:at + 14])[0]; last = max(last, grain)
        if pages > 2:
            for size in split(table):
                if size and body < len(data): packets += long(data[body:body + 2])
                body += size
        at = max(body, at + 27)
    return max(last / 48_000, packets / 1000) or None

def split(table):
    out, size = [], 0
    for b in table:
        size += b
        if b < 255: out.append(size); size = 0
    return out

def long(head):
    """Milliseconds in one Opus packet, from its first two bytes (RFC 6716, 3.1)."""
    n = head[0] >> 3
    each = [10, 20, 40, 60][n % 4] if n < 12 else [10, 20][n % 2] if n < 16 else [2.5, 5, 10, 20][n % 4]
    c = head[0] & 3
    return each * (1 if c == 0 else 2 if c < 3 else (head[1] & 63 if len(head) > 1 else 0))

def for_telephone(data, where):
    """A recording as messengers want one, in Ogg with Opus. As it came, where that can't be made."""
    if data[:4] == b"OggS" or not has_ffmpeg(): return data
    kind = "wav" if data[:4] == b"RIFF" else "flac" if data[:4] == b"fLaC" else "mp3"
    raw, out = f"{where}/said", f"{where}/said.ogg"; open(raw, "wb").write(data)
    ok, _ = ffmpeg("-f", kind, "-i", f"file:{raw}", "-map", "0:a:0", "-ac", "1", "-c:a", "libopus", "-b:a", "24k", "-application", "voip", "-f", "ogg", "-y", f"file:{out}")
    return open(out, "rb").read() if ok and os.path.getsize(out) else data
