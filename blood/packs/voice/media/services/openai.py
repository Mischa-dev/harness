"""Anything that speaks as OpenAI does: /v1/audio/transcriptions, /v1/audio/speech and /v1/images/generations and edits.

    {"kind": "openai", "url": "https://api.openai.com/v1", "key": "voice-openai",
     "hear": {"model": "gpt-transcribe", "languages": true, "price": 0.006}, "speak": {"model": "tts-1", "voice": "alloy", "price": 0.000015},
     "draw": {"model": "gpt-image-2.6-flare", "size": "1024x1024", "price": 0.05}}

It is written from openai/openai-openapi, version 2.3.0 of the API, read on 26 December 2026. The prices are only examples.

`key` is the name of a route of the broker, which has the key itself. With `languages` a model is told several languages that it may
be, as `gpt-transcribe` wants it, and else one. `more` adds fields to a request as they are."""
import base64, hashlib, json
from kit import Trouble

def form(fields, files):
    """multipart/form-data (RFC 7578). The boundary is made of what is in there, so it can't stand in it by chance."""
    mark = "harness-" + hashlib.sha256(b"".join(d for _, _, _, d in files) + repr(fields).encode()).hexdigest()[:40]; out = b""
    for k, v in fields: out += f'--{mark}\r\ncontent-disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    for k, name, kind, data in files: out += f'--{mark}\r\ncontent-disposition: form-data; name="{k}"; filename="{name}"\r\ncontent-type: {kind}\r\n\r\n'.encode() + data + b"\r\n"
    return out + f"--{mark}--\r\n".encode(), f"multipart/form-data; boundary={mark}"

def more(o): return {k: v for k, v in (o.get("more") or {}).items()}

def hear(job):
    data, kind, end = job.recording(); o = job.options
    fields = [("model", o["model"]), ("response_format", o.get("format", "json")), *more(o).items()]
    if o.get("languages"): fields += [("languages[]", l) for l in ([job.language] if job.language else job.languages)]
    elif job.language: fields.append(("language", job.language))
    # What the sender called it never gets there.
    body, kind = form(fields, [("file", f"recording.{end}", kind, data)])
    got = job.send("/audio/transcriptions", body, kind).json()
    if not isinstance(got.get("text"), str): raise Trouble("its answer has no text")
    used = got.get("usage") or {}; found = got.get("languages") or []
    return {"text": got["text"], "language": got.get("language") or (found[0].get("code") if len(found) == 1 and isinstance(found[0], dict) else "") or "", "seconds": used.get("seconds")}

def speak(job):
    o = job.options
    return job.send("/audio/speech", json.dumps({"model": o["model"], "voice": o.get("voice", "alloy"), "input": job.text, "response_format": o.get("format", "opus"), **more(o)}).encode(), "application/json").bytes()

def draw(job):
    o = job.options; fields = {"model": o["model"], "prompt": job.text, "n": 1, "size": job.size or o.get("size", "auto"), **more(o)}
    if job.pictures:
        ends = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
        body, kind = form(list(fields.items()), [("image[]", f"picture-{i}.{ends[m]}", m, d) for i, (m, d) in enumerate(job.pictures)])
        got = job.send("/images/edits", body, kind).json()
    else: got = job.send("/images/generations", json.dumps(fields).encode(), "application/json").json()
    try: return base64.b64decode(got["data"][0]["b64_json"], validate=True)
    except (KeyError, IndexError, TypeError, ValueError): raise Trouble('its answer has no picture in it. Some models need "more": {"response_format": "b64_json"}') from None
