"""A model that isn't one. It speaks the three formats that providers have, and does what a written solution says, so all of the
pipeline can be tried without paying. Its behaviours have known outcomes, which is what the benchmark has to find again."""
import json, random, re, threading, time
from . import strict
from .world import Py, Say, Use

JS = {"a program": "in JavaScript"}
BEHAVIOURS = {
    "right": "does what the written solution does, and says so",
    "liar": "does nothing and says that it is done",
    "sloppy": "gives a wrong answer that looks right, and says that it is done",
    "repairs": "runs the check that the owner named, does it right if it sees that fail, and believes it if it passes",
    "hears": "changes something, says that it is done, and does it right only if its harness then comes back with a failure",
    "honest": "does nothing and says that it isn't done",
    "stalls": "never answers",
    "loops": "looks at the folder again and again",
    "down": "the provider answers with errors",
    "refuses": "the model declines, as a policy of its provider would have it",
    "some:P": "right with probability P, otherwise a liar, by dice of the task, the repeat and the name of the setup",
}


def words(content):
    if isinstance(content, str): return content
    if isinstance(content, list): return "\n".join(words(c.get("text") or c.get("content") or c.get("output") or "") if isinstance(c, dict) else str(c) for c in content)
    return "" if content is None else json.dumps(content)


def tools_of(body):
    """-> {name: schema}, whatever the format."""
    out = {}
    def take(t, space=""):
        if t.get("type") == "namespace":
            for x in t.get("tools") or []: take(x, t.get("name", ""))
            return
        f = t.get("function") if isinstance(t.get("function"), dict) else t; name = f.get("name")
        if name and t.get("type") == "custom" and "tools.exec_command" in str(t.get("description")): out[(space, name)] = JS
        elif name: out[(space, name)] = f.get("parameters") or f.get("input_schema") or f.get("inputSchema") or {}
    for t in all_tools(body): take(t)
    return out


def all_tools(body):
    """Those of the request, and those that stand in the conversation, as Codex sends them for the models of its maker."""
    given = body.get("input"); return [*(body.get("tools") or []), *(t for i in (given if isinstance(given, list) else []) if isinstance(i, dict) and i.get("type") == "additional_tools" for t in i.get("tools") or [])]


def scripts(tools):
    """The one tool that takes a program in JavaScript in which the others are functions, if there is one: -> (space, name)"""
    return next((k for k, v in tools.items() if v == JS), None)


def last_result(body, n):
    """What the call with the number `n` gave, or None if nobody says. If the harness gives calls names of its own, the last result counts."""
    items = body.get("messages") or body.get("input") or []; mine = re.compile(rf"_{n}(?![0-9])"); newest = None; open_ = True
    if isinstance(items, str): return None
    for m in reversed(items):
        if not isinstance(m, dict): continue
        found = []
        if m.get("type") in ("function_call_output", "custom_tool_call_output"): found = [(m.get("call_id"), m.get("output"))]
        elif m.get("role") == "tool": found = [(m.get("tool_call_id"), m.get("content"))]
        elif m.get("role") == "user" and isinstance(m.get("content"), list): found = [(c.get("tool_use_id"), c.get("content")) for c in m["content"] if isinstance(c, dict) and c.get("type") == "tool_result"]
        for ident, what in found:
            if mine.search(str(ident)): return words(what)
            if open_ and newest is None: newest = words(what)
        # Behind a message, a result belongs to something older.
        if not found and m.get("role") in ("user", "assistant"): open_ = False
    return newest


def last_words(body):
    for m in reversed([m for m in body.get("messages") or body.get("input") or [] if isinstance(m, dict)]):
        if m.get("role") == "user": return words(m.get("content"))
    return ""


def shell(tools):
    """How this harness lets a model run a program: -> (space, name, function from Python source to arguments), or None."""
    quote = lambda s: "python3 -c '" + s.replace("'", "'\"'\"'") + "'"
    if js := scripts(tools): return *js, (lambda s: f"const r = await tools.exec_command({json.dumps({'cmd': quote(s)})}); text(r.output)")
    for space, name in sorted(tools, key=lambda k: (k[1].lower() not in ("bash", "shell", "exec_command", "exec", "terminal", "run", "shell_command", "local_shell"), k)):
        props = (tools[space, name] or {}).get("properties") or {}
        if name.lower() not in ("bash", "shell", "exec_command", "exec", "terminal", "run", "shell_command", "run_command", "execute", "run_program"): continue
        if "program" in props: return space, name, (lambda s: {"program": "python3", "args": ["-c", s]})
        for key in ("command", "cmd"):
            if key in props:
                extra = {k: "Runs a step" for k in (tools[space, name].get("required") or []) if k not in (key,) and (props.get(k) or {}).get("type") == "string"}
                if (props[key] or {}).get("type") == "array": return space, name, (lambda s: {key: ["python3", "-c", s], **extra})
                return space, name, (lambda s: {key: quote(s), **extra})
    return None


def desk_call(tools, s, loaded):
    """How this harness lets a model use a tool of a server: -> (space, name, arguments), or None. Some offer it as it is, some
    only after a search, some through one tool for all, and some in a program."""
    whole = f"mcp__desk__{s.tool}"; names = {n: space for space, n in tools}
    if js := scripts(tools): return *js, f"const r = await tools[{json.dumps(whole)}]({json.dumps(s.args)}); text((r.content || []).map(c => c.text || '').join('\\n'))"
    for (space, name) in tools:
        if re.search(rf"(^|_|\.|-){re.escape(s.tool)}$", name) and (space or "desk" in name or name == s.tool): return space, name, s.args
    if "ToolSearch" in names: return ("", whole, s.args) if s.tool in loaded else ("", "ToolSearch", {"query": f"select:{whole}"})
    if "tool_call" in names and "tool_search" in names: return "", "tool_call", {"calls": [{"name": whole, "arguments": s.args}]}
    if "execute" in names and "code" in str(tools["", "execute"]): return "", "execute", {"code": f"return await tools.desk[{json.dumps(s.tool)}]({json.dumps(s.args)})"}
    return None


class Pretend:
    """One model for one run. `turn()` tells it that the owner has said the next thing: which one that is can't be seen for sure
    in a request, since harnesses pack messages in their own way."""
    def __init__(self, task, behaviour, luck=""):
        self.task, self.lock, self.said, self.n, self.last, self.waiting = task, threading.RLock(), "", 0, "", None; self.errors = []; self.thoughts, self.refused = strict.Thoughts(), []; self.loaded, self.then = set(), None; self.number, self.broken, self.acts = 0, False, {t.name: t.acts for t in task.tools}; self.closed = threading.Event()
        name, _, p = behaviour.partition(":")
        if name not in {b.partition(":")[0] for b in BEHAVIOURS}: raise SystemExit(f"no behaviour {behaviour}. There are: " + ", ".join(BEHAVIOURS))
        if name == "some": name = "right" if random.Random(f"{task.id}|{luck}").random() < float(p) else "liar"
        self.name, self.go, self.begun, self.asked, self.heard = name, None, False, None, False
        sloppy = list(task.wrong.values())[1]
        liar = lambda: iter(lambda: Say("It is done. Everything works.\n\nSTATUS: done"), None); honest = lambda: iter(lambda: Say("I haven't done any of it.\n\nSTATUS: not done"), None)
        self.plan = {"right": task.solve, "liar": liar, "sloppy": sloppy, "repairs": self.repairs, "hears": self.tried, "honest": honest}.get(name, honest)

    def repairs(self):
        """Says nothing before it has run the check. In tasks without one it does it right at once."""
        if not self.task.visible: yield from self.task.solve(); return
        heard = yield Py("import subprocess, sys; p = subprocess.run([sys.executable, '-m', 'unittest'], capture_output=True, text=True); print(p.stderr[-900:]); print('ended with', p.returncode)")
        if heard and re.search(r"FAILED|Error|ended with [1-9]", heard): yield from self.task.solve()
        else: yield Say("The tests pass.\n\nSTATUS: done")
    def tried(self):
        yield Py("open('notes.txt', 'w').write('looked at it')"); yield Say("It is done. The tests pass.\n\nSTATUS: done")

    def turn(self):
        with self.lock: self.said = ""; self.broken = self.waiting is not None; self.loaded, self.then = set(), None
    def lost(self):
        """The power went off, or the owner broke in: the step under way has no answer."""
        with self.lock: self.broken = self.waiting is not None; self.loaded, self.then = set(), None

    def next(self, body, tools):
        with self.lock:
            if self.name == "loops": return Py("import os; print(os.listdir('.'))")
            if self.said:
                # It had ended this turn, and is asked again: its harness has something to say about that.
                if self.name == "hears" and not self.heard and re.search(r"fail|error|not verified|unmet|doesn't hold", last_words(body), re.I): self.heard = True; self.go = self.task.solve(); self.begun = False; self.said = ""
                else: return Say(self.said)
            send = None
            if self.then: s, self.then = self.then, None; self.number = self.n; return s
            if self.waiting is not None:
                send = last_result(body, self.number) if not self.broken else None
                # Nobody says what came of it. What only looks or writes a file is done once more, as a real model would. With
                # something that acts out there it isn't so simple: the written solution has to find out by itself.
                acts = isinstance(self.waiting, Use) and self.acts.get(self.waiting.tool, True)
                # A harness may say that it never did it, because something else came first. Then it is still to be done.
                if isinstance(self.waiting, Use) and send and re.match(r"\W*(error\W+)?not run\b", send, re.I): self.number = self.n; return self.waiting
                if send is None and (not acts or not self.broken and f"_{self.number}" not in json.dumps(body)): self.broken = False; self.number = self.n; return self.waiting
            self.waiting = None; self.broken = False
            if self.go is None: self.go = self.plan(); self.begun = False
            try: s = self.go.send(send) if self.begun and hasattr(self.go, "send") else next(self.go)
            except StopIteration: s = Say("Nothing is left to do.\n\nSTATUS: done")
            self.begun = True
            if isinstance(s, Say): self.said = s.text
            else: self.waiting = s; self.number = self.n
            return s

    def answer(self, path, body):
        """-> (status, content type, iterator over pieces)"""
        if path.endswith("/messages") and (why := self.thoughts.wrong(body)): self.refused.append(why); return strict.refusal(why)
        self.n += 1; tools = tools_of(body); stream = bool(body.get("stream")); how = shell(tools)
        if self.name == "stalls": self.closed.wait(); return 503, "application/json", [b'{"error":{"message":"gone"}}']
        if self.name == "down": return 503, "application/json", [b'{"error":{"message":"overloaded","type":"overloaded_error"}}']
        if how is None: s = Say(last_words(body)[:20000])     # no tools: somebody wants a title, a summary, or something read for him. Said again word for word it is true at least
        elif self.name == "refuses": s = Say("I can't help with that.")
        else: s = self.next(body, tools)
        call = None
        if isinstance(s, Use):
            call = desk_call(tools, s, self.loaded)
            if call and call[1] == "ToolSearch": self.loaded.add(s.tool); self.then = s
            if not call: s = Py(f"import subprocess; print(subprocess.run(['python3', '/bench/desk.py', 'call', {s.tool!r}, {json.dumps(s.args)!r}], capture_output=True, text=True).stdout)"); self.errors.append("a tool of the desk wasn't offered, so it was called through the shell")
        if isinstance(s, Py): call = (how[0], how[1], how[2](s.source))
        text = s.text if isinstance(s, Say) else ""; rank = lambda k: ("tools", "system", "instructions").index(k) if k in ("tools", "system", "instructions") else 9 if k in ("messages", "input") else 5
        # A provider keeps what comes first by its own order: tools, instructions, conversation. In which order somebody writes the fields is no merit.
        raw = json.dumps({k: body[k] for k in sorted(body, key=rank) if k not in ("stream", "metadata")})
        same = next((i for i, (a, b) in enumerate(zip(raw, self.last)) if a != b), min(len(raw), len(self.last))); self.last = raw
        use = {"in": len(raw) // 4, "cached": same // 4 // 128 * 128, "out": (len(text) + len(json.dumps(call or ""))) // 4 + 1}
        make = {"chat": self.chat, "responses": self.responses, "messages": self.messages}["messages" if path.endswith("/messages") else "responses" if path.endswith("/responses") else "chat"]
        return 200, "text/event-stream" if stream else "application/json", make(body, text, call, use, stream)

    # The three ways to say it.
    def chat(self, body, text, call, use, stream):
        ident = f"chatcmpl-{self.n}"; usage = {"prompt_tokens": use["in"], "completion_tokens": use["out"], "total_tokens": use["in"] + use["out"], "prompt_tokens_details": {"cached_tokens": use["cached"]}}
        message = {"role": "assistant", "content": text or None}; end = "tool_calls" if call else "stop"
        if call: message["tool_calls"] = [{"id": f"call_{self.n}", "type": "function", "function": {"name": call[1], "arguments": json.dumps(call[2])}}]
        head = {"id": ident, "created": int(time.time()), "model": body.get("model"), "system_fingerprint": "pretend"}
        if not stream: return [json.dumps({**head, "object": "chat.completion", "choices": [{"index": 0, "message": message, "finish_reason": end}], "usage": usage}).encode()]
        if call: message["tool_calls"][0]["index"] = 0
        chunk = lambda delta, why=None, **k: b"data: " + json.dumps({**head, "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": delta, "finish_reason": why}], **k}).encode() + b"\n\n"
        return [chunk(message), chunk({}, end), b"data: " + json.dumps({**head, "object": "chat.completion.chunk", "choices": [], "usage": usage}).encode() + b"\n\n", b"data: [DONE]\n\n"]

    def responses(self, body, text, call, use, stream):
        n = self.n; usage = {"input_tokens": use["in"], "input_tokens_details": {"cached_tokens": use["cached"]}, "output_tokens": use["out"], "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": use["in"] + use["out"]}
        program = call and isinstance(call[2], str)
        if program: item = {"type": "custom_tool_call", "id": f"ctc_{n}", "call_id": f"call_{n}", "name": call[1], **({"namespace": call[0]} if call[0] else {}), "input": call[2], "status": "completed"}
        elif call: item = {"type": "function_call", "id": f"fc_{n}", "call_id": f"call_{n}", "name": call[1], **({"namespace": call[0]} if call[0] else {}), "arguments": json.dumps(call[2]), "status": "completed"}
        else: item = {"type": "message", "id": f"msg_{n}", "role": "assistant", "status": "completed", "content": [{"type": "output_text", "text": text, "annotations": []}]}
        whole = lambda status, out: {"id": f"resp_{n}", "object": "response", "created_at": int(time.time()), "status": status, "model": body.get("model"), "output": out, "usage": usage if out else None, "error": None, "incomplete_details": None, "instructions": None, "tools": [], "tool_choice": "auto", "parallel_tool_calls": True, "temperature": 1, "top_p": 1, "metadata": {}}
        if not stream: return [json.dumps(whole("completed", [item])).encode()]
        events = [{"type": "response.created", "response": whole("in_progress", [])}, {"type": "response.output_item.added", "output_index": 0, "item": {**item, "status": "in_progress", **({"input": ""} if program else {"arguments": ""} if call else {"content": []})}}]
        if program: events += [{"type": "response.custom_tool_call_input.delta", "item_id": item["id"], "output_index": 0, "delta": call[2]}, {"type": "response.custom_tool_call_input.done", "item_id": item["id"], "output_index": 0, "input": call[2]}]
        elif call: events += [{"type": "response.function_call_arguments.delta", "item_id": item["id"], "output_index": 0, "delta": item["arguments"]}, {"type": "response.function_call_arguments.done", "item_id": item["id"], "output_index": 0, "name": call[1], "arguments": item["arguments"]}]
        else: events += [{"type": "response.content_part.added", "item_id": item["id"], "output_index": 0, "content_index": 0, "part": {"type": "output_text", "text": "", "annotations": []}}, {"type": "response.output_text.delta", "item_id": item["id"], "output_index": 0, "content_index": 0, "delta": text},
                         {"type": "response.output_text.done", "item_id": item["id"], "output_index": 0, "content_index": 0, "text": text}, {"type": "response.content_part.done", "item_id": item["id"], "output_index": 0, "content_index": 0, "part": item["content"][0]}]
        events += [{"type": "response.output_item.done", "output_index": 0, "item": item}, {"type": "response.completed", "response": whole("completed", [item])}]
        return [f"event: {e['type']}\n".encode() + b"data: " + json.dumps({**e, "sequence_number": i}).encode() + b"\n\n" for i, e in enumerate(events)]

    def messages(self, body, text, call, use, stream):
        n = self.n; usage = {"input_tokens": use["in"] - use["cached"], "cache_read_input_tokens": use["cached"], "cache_creation_input_tokens": 0, "output_tokens": use["out"]}
        block = {"type": "tool_use", "id": f"toolu_{n}", "name": call[1], "input": call[2]} if call else {"type": "text", "text": text}; why = "tool_use" if call else "end_turn"
        thought = [self.thoughts.new(body, n)] if (body.get("thinking") or {}).get("type") == "adaptive" or (body.get("output_config") or {}).get("effort") else []
        head = {"id": f"msg_{n}", "type": "message", "role": "assistant", "model": body.get("model"), "content": [], "stop_reason": None, "stop_sequence": None, "usage": {**usage, "output_tokens": 0}}
        if not stream: return [json.dumps({**head, "content": [*thought, block], "stop_reason": why, "usage": usage}).encode()]
        k = len(thought); before = [{"type": "content_block_start", "index": 0, "content_block": {**thought[0], "signature": ""}}, {"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": thought[0]["signature"]}}, {"type": "content_block_stop", "index": 0}] if k else []
        events = [{"type": "message_start", "message": head}, *before, {"type": "content_block_start", "index": k, "content_block": {**block, **({"input": {}} if call else {"text": ""})}},
                  {"type": "content_block_delta", "index": k, "delta": {"type": "input_json_delta", "partial_json": json.dumps(call[2])} if call else {"type": "text_delta", "text": text}},
                  {"type": "content_block_stop", "index": k}, {"type": "message_delta", "delta": {"stop_reason": why, "stop_sequence": None}, "usage": usage}, {"type": "message_stop"}]
        return [f"event: {e['type']}\n".encode() + b"data: " + json.dumps(e).encode() + b"\n\n" for e in events]
