#!/usr/bin/env python3
"""Small open models on this machine, free and without an account.

    models.py fetch [NAME ...]          download into the cache (all of them without a name)
    models.py serve NAME [--port N] [--ctx N] [--threads N] [--slots N]
    models.py speed NAME [--threads N]  start it, measure it, stop it. Prints JSON
    models.py list

Everything is pinned by sha256 and checked before it gets its final name. The cache is $IQ_MODELS,
and has to be outside the repository: these files are gigabytes.
"""
import argparse, hashlib, json, os, shutil, signal, subprocess, sys, tarfile, time, urllib.error, urllib.request

CACHE = os.environ.get("IQ_MODELS", os.path.expanduser("~/.cache/harness-iq"))
HUB = ("https://auth.docker.io/token?service=registry.docker.io", "registry-1.docker.io")

# name: (registry, repository, sha256 of the GGUF, bytes). Found under the tag in the comment.
MODELS = {
    # 1.7b-q8_0. It can think, so requests must turn that off: see `ask_body`.
    "qwen3-1.7b": (HUB, "ai/qwen3", "0becaa825564295d82e9af4d008bca5f8b7f5f73bf1c6a0b58f7c53ef26b47fd", 1834426944),
    # 4b-instruct-2507-q4_K_M. This one never thinks.
    "qwen3-4b": (HUB, "ai/qwen3", "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597", 2497281120),
    # 3B-Q4_K_M. Another family, made for tools.
    "granite-3b": (HUB, "ai/granite-4.0-micro", "c65ae1b255525e2872190853eb5a12a820d9dadf0408c5c01c2d1b5aee80b90f", 1942564192),
}
# llama.cpp b13642 for x86-64 without a GPU, from its releases. It picks the code for this processor.
ENGINE = ("https://github.com/ggml-org/llama.cpp/releases/download/b13642/llama-b13642-bin-ubuntu-x64.tar.gz",
          "2facaca94bc20f10f734bfdc1d27b031cb1f9b1f7d07b996392d109edcd4e36a", 24813951)


def download(address, digest, size, path, token=lambda: None):
    """Downloads one file, going on where an earlier try stopped."""
    if os.path.exists(path):
        return path
    part = path + ".part"
    for attempt in range(6):
        have = os.path.getsize(part) if os.path.exists(part) else 0
        if have >= size:
            break
        try:
            ask = urllib.request.Request(address)
            # The registry sends us on to a store that must not get the token, so it is a header that
            # isn't sent again.
            if key := token():
                ask.add_unredirected_header("Authorization", "Bearer " + key)
            if have:
                ask.add_header("Range", f"bytes={have}-")
            with urllib.request.urlopen(ask, timeout=120) as r:
                if have and r.status != 206:
                    have = 0
                with open(part, "ab" if have else "wb") as f:
                    shutil.copyfileobj(r, f, 1 << 20)
        except (urllib.error.URLError, OSError) as e:
            print(f"  again, after: {e}", file=sys.stderr)
            time.sleep(2 ** attempt)
    h = hashlib.sha256()
    with open(part, "rb") as f:
        while b := f.read(1 << 22):
            h.update(b)
    if h.hexdigest() != digest:
        os.remove(part)
        sys.exit(f"{address}: the file has another sha256 than the pinned one. It was thrown away")
    os.rename(part, path)
    return path


def fetch_engine():
    address, digest, size = ENGINE
    root = os.path.join(CACHE, "engine-" + digest[:12])
    if not os.path.exists(root):
        path = download(address, digest, size, os.path.join(CACHE, "engine.tar.gz"))
        shutil.rmtree(root + ".part", ignore_errors=True)
        with tarfile.open(path) as t:
            t.extractall(root + ".part", filter="data")
        os.remove(path)
        os.rename(root + ".part", root)
    return os.path.join(root, "llama-b13642")


def fetch(name):
    (auth, host), repo, digest, size = MODELS[name]

    def token():
        with urllib.request.urlopen(f"{auth}&scope=repository:{repo}:pull", timeout=60) as r:
            return json.load(r)["token"]
    return download(f"https://{host}/v2/{repo}/blobs/sha256:{digest}", digest, size, os.path.join(CACHE, name + ".gguf"), token)


def command(name, port, ctx, threads, slots=1):
    model, root = fetch(name), fetch_engine()
    # Others work on this machine too: a low priority, and no spinning while a thread waits.
    return ["nice", "-n", "10", os.path.join(root, "llama-server"), "--poll", "0", "-m", model, "--host", "127.0.0.1", "--port", str(port),
            "-c", str(ctx * slots), "-np", str(slots), "-t", str(threads), "-tb", str(threads), "--jinja", "--no-webui",
            "--cache-ram", "0"]  # Without this it keeps up to 8 GB of old prompts.


class Server:
    """`with Server("qwen3-4b") as address:`"""
    def __init__(self, name, port=8391, ctx=16384, threads=2):
        self.name, self.port, self.ctx, self.threads = name, port, ctx, threads

    def __enter__(self):
        # Two models at once are too much for the memory here.
        if subprocess.run(["pgrep", "-x", "llama-server|llama-bench"], stdout=subprocess.DEVNULL).returncode == 0:
            sys.exit("a model is loaded already. One at a time")
        args = command(self.name, self.port, self.ctx, self.threads)
        self.log = open(os.path.join(CACHE, "server.log"), "w")
        self.p = subprocess.Popen(args, stdout=self.log, stderr=self.log)
        address = f"http://127.0.0.1:{self.port}"
        for _ in range(240):
            if self.p.poll() is not None:
                sys.exit(f"the server stopped. See {self.log.name}")
            try:
                urllib.request.urlopen(address + "/health", timeout=2).read()
                return address
            except OSError:
                time.sleep(0.5)
        self.__exit__()
        sys.exit("the server didn't start in two minutes")

    def __exit__(self, *_):
        self.p.send_signal(signal.SIGTERM)
        try:
            self.p.wait(10)
        except subprocess.TimeoutExpired:
            self.p.kill()


def ask_body(messages, tools=None, most=300, seed=1):
    """An OpenAI-style request that gives the same answer every time, without thinking."""
    body = {"model": "local", "messages": messages, "temperature": 0, "seed": seed, "max_tokens": most,
            "cache_prompt": True, "chat_template_kwargs": {"enable_thinking": False}}
    if tools:
        body["tools"] = tools
    return body


def ask(address, messages, tools=None, most=300, timeout=600, **more):
    body = {**ask_body(messages, tools, most), **more}
    r = urllib.request.Request(address + "/v1/chat/completions", json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(r, timeout=timeout) as f:
        return json.load(f)


REMIND = [{"type": "function", "function": {"name": "remind", "description": "Come back to something later. Give `at` as YYYY-MM-DD HH:MM.",
    "parameters": {"type": "object", "properties": {"key": {"type": "string"}, "text": {"type": "string"}, "at": {"type": "string"}}, "required": ["key", "text", "at"]}}}]


def speed(name, threads):
    out = {"model": name, "threads": threads, "load": os.getloadavg()[0], "prompt": []}
    server = Server(name, threads=threads, ctx=32768)
    with server as address:
        for lines in (20, 80, 320, 800):
            # A different first line each time, so nothing is cached.
            text = "\n".join(f"{lines}-{i}: on shelf {i * 7 % 91} there are {i * 13 % 57} boxes of part {i * 31 % 997}." for i in range(lines))
            r = ask(address, [{"role": "user", "content": text + "\n\nWrite a story of 100 words about this store."}], most=100)
            t = r["timings"]
            out["prompt"].append({"tokens": t["prompt_n"], "per_second": round(t["prompt_per_second"], 1),
                                  "seconds": round(t["prompt_ms"] / 1000, 1), "written_per_second": round(t["predicted_per_second"], 1)})
        # Tool calls: made when it should, not made when it shouldn't, and the result is used.
        ask1 = [{"role": "system", "content": "Now: Mon 2026-03-02 09:00."}, {"role": "user", "content": "Remind me tomorrow at 14:30 to call the plumber."}]
        r1 = ask(address, ask1, REMIND)["choices"][0]
        calls = r1["message"].get("tool_calls") or []
        good = len(calls) == 1 and r1["finish_reason"] == "tool_calls" and json.loads(calls[0]["function"]["arguments"]).get("at") == "2026-03-03 14:30"
        r2 = ask(address, ask1[:1] + [{"role": "user", "content": "What is 2 + 3?"}], REMIND)["choices"][0]
        after = ""
        if calls:
            r3 = ask(address, ask1 + [r1["message"], {"role": "tool", "tool_call_id": calls[0]["id"], "content": "Set for Tue 2026-03-03 14:30."}], REMIND)
            after = r3["choices"][0]["message"]["content"]
        out["tools"] = {"called_right": good, "left_alone": not r2["message"].get("tool_calls"), "after_the_result": after,
                        "call": calls[0]["function"] if calls else r1["message"].get("content")}
        with open(f"/proc/{server.p.pid}/status") as f:
            out["resident_mb"] = next(int(l.split()[1]) // 1024 for l in f if l.startswith("VmHWM"))
    return out


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("what", choices=["fetch", "serve", "speed", "list"])
    a.add_argument("names", nargs="*")
    a.add_argument("--port", type=int, default=8391)
    a.add_argument("--ctx", type=int, default=16384)
    a.add_argument("--threads", type=int, default=2)
    a.add_argument("--slots", type=int, default=1)
    o = a.parse_args()
    for n in o.names:
        if n not in MODELS:
            sys.exit(f"no model {n}. There are: {', '.join(MODELS)}")
    os.makedirs(CACHE, exist_ok=True)
    if o.what == "list":
        print("\n".join(MODELS))
    elif o.what == "fetch":
        print(fetch_engine(), flush=True)
        for n in o.names or MODELS:
            print(fetch(n), flush=True)
    elif o.what == "serve":
        args = command(o.names[0], o.port, o.ctx, o.threads, o.slots)
        os.execvp(args[0], args)
    else:
        for n in o.names or MODELS:
            print(json.dumps(speed(n, o.threads)), flush=True)


if __name__ == "__main__":
    main()
