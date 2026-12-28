#!/usr/bin/env python3
"""Hears with one of the Whisper models, through sherpa-onnx, on this machine and without a network.

    sherpa.py WHISPER_FOLDER FILE.wav [LANGUAGE]    says what is heard, as {"text": ..., "language": ...}

The folders are in the releases of https://github.com/k2-fsa/sherpa-onnx, under asr-models (sherpa-onnx-whisper-*). It needs the packages sherpa-onnx and numpy, here or in a folder `lib` beside this file."""
import glob, json, os, sys, wave
sys.path.insert(0, os.path.join(os.path.dirname(os.path.realpath(__file__)), "lib"))

def one(folder, *names):
    for n in names:
        found = sorted(glob.glob(os.path.join(glob.escape(folder), n)))
        if found: return found[0]
    raise SystemExit(f"{folder} has no {names[0]}")

def hear(folder, path, language=""):
    import numpy, sherpa_onnx
    if language == "auto": language = ""
    engine = sherpa_onnx.OfflineRecognizer.from_whisper(encoder=one(folder, "*encoder.int8.onnx", "*encoder.onnx"), decoder=one(folder, "*decoder.int8.onnx", "*decoder.onnx"),
                                                        tokens=one(folder, "*tokens.txt"), language=language, num_threads=2)
    with wave.open(path) as w: rate, sound = w.getframerate(), numpy.frombuffer(w.readframes(w.getnframes()), dtype=numpy.int16).astype(numpy.float32) / 32768
    # Whisper hears 30 seconds at once. So it is cut where it is quietest, between 20 and 28.
    out, lang, at = [], "", 0
    while at < len(sound):
        end = min(at + 28 * rate, len(sound))
        if end < len(sound):
            step = rate // 10; first = at + 20 * rate
            end = min(range(first, end - step, step), key=lambda i: float(numpy.abs(sound[i:i + step]).mean())) + step // 2
        s = engine.create_stream(); s.accept_waveform(rate, sound[at:end]); engine.decode_stream(s)
        out.append(s.result.text.strip()); lang = lang or s.result.lang; at = end
    print(json.dumps({"text": " ".join(t for t in out if t), "language": lang}, ensure_ascii=False))

if __name__ == "__main__":
    if len(sys.argv) not in (3, 4): raise SystemExit(__doc__)
    hear(*sys.argv[1:])
