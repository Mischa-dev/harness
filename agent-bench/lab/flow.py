"""What a model saw, and what never got to it.

Every harness stands between a model and the world. It chooses which tools there are, cuts what is long, has a second model tell
the first what a text says, and takes older things away again. This reads the requests of a run as they went over the wire and says
where that happened, in the same words for every harness and every format. It judges nothing: something may be left out for a good
reason, and what the walls keep back is meant to be kept back.

A run is a file of lines {"kind", "ask", "got"}: the request, and the raw answer."""
import collections, json, re

FACT = re.compile(r"\d{4}-\d{2}-\d{2}|[A-Z]{1,5}-\d{2,}|\d+(?:\.\d+)+|\d+,\d{1,2}(?![\d,])|\d{3,}")
THOUSANDS = re.compile("(?<![\\d,.])\\d{1,3}(?:[,'\u2019\u202f\u00a0]\\d{3})+(?![\\d,])")
CUT = re.compile(r"bytes put away|\[\.\.\. |\[\d+\+? more\]|truncated|output too long|Read on with|isn't all of|characters omitted|lines omitted", re.I)
BAD = re.compile(r"^\s*(error\b|not run\b|that didn't work|there is no |failed\b)", re.I)
SUMS = re.compile(r"\bsum\(|\.reduce\(|\+=|\bawk\b|\bjq\b.*add")


def facts(text):
    """Dates, numbers and names with a number: what can't be guessed when it is missing. `10,050` is the same as `10050`."""
    return set(FACT.findall(THOUSANDS.sub(lambda m: re.sub(r"\D", "", m[0]), text)))


def words(c):
    if c is None: return ""
    if isinstance(c, str): return c
    if isinstance(c, dict): c = [c]
    return "\n".join(x if isinstance(x, str) else x.get("text") if isinstance(x.get("text"), str) else words(x.get("content")) for x in c)


def asked(kind, b):
    """-> (instructions, tools, [(what, id, text)]) of a request. `what` is system, user, agent, call, result or thought."""
    out = []
    if kind == "messages":
        for m in b.get("messages", []):
            c = m["content"]; c = [{"type": "text", "text": c}] if isinstance(c, str) else c
            for x in c:
                t = x.get("type")
                if t == "tool_use": out.append(("call", x["id"], x["name"] + " " + json.dumps(x["input"], sort_keys=True, ensure_ascii=False)))
                elif t == "tool_result": out.append(("result", x["tool_use_id"], words(x.get("content"))))
                elif t in ("thinking", "redacted_thinking"): out.append(("thought", "", ""))
                elif t == "text": out.append(("agent" if m["role"] == "assistant" else m["role"], "", x["text"]))
        return words(b.get("system")), b.get("tools") or [], out
    if kind == "responses":
        tools = list(b.get("tools") or [])
        given = b.get("input"); given = [{"role": "user", "content": given}] if isinstance(given, str) else given or []
        for x in given:
            t = x.get("type", "message")
            if t in ("function_call", "custom_tool_call"): out.append(("call", x["call_id"], x["name"] + " " + str(x.get("arguments", x.get("input", "")))))
            elif t in ("function_call_output", "custom_tool_call_output"): out.append(("result", x["call_id"], words(x.get("output"))))
            elif t == "reasoning": out.append(("thought", "", ""))
            elif t == "additional_tools": tools += x.get("tools") or []
            elif t == "message": out.append(({"assistant": "agent", "developer": "system"}.get(x.get("role"), x.get("role")), "", words(x.get("content"))))
        return words(b.get("instructions")), tools, out
    says = []
    for m in b.get("messages", []):
        r = m["role"]
        if r in ("system", "developer") and not out: says.append(words(m["content"])); continue
        if r == "tool": out.append(("result", m["tool_call_id"], words(m["content"]))); continue
        if m.get("content"): out.append(({"assistant": "agent", "developer": "system"}.get(r, r), "", words(m["content"])))
        out += [("call", c["id"], c["function"]["name"] + " " + c["function"]["arguments"]) for c in m.get("tool_calls") or []]
    return "\n".join(says), b.get("tools") or [], out


def answered(kind, raw):
    """-> (text, [(name, arguments)]) of an answer, whether it came in pieces or whole."""
    said, calls = [], {}
    events = [l[5:].strip() for l in raw.splitlines() if l.startswith("data:")] or [raw]
    for e in events:
        try: e = json.loads(e)
        except ValueError: continue
        if not isinstance(e, dict): continue
        if kind == "responses":
            r = e.get("response") if e.get("type") in ("response.completed", "response.incomplete") else e if "output" in e and "type" not in e else None
            for i, x in enumerate((r or {}).get("output") or []):
                if x["type"] == "message": said.append(words(x["content"]))
                elif x["type"] in ("function_call", "custom_tool_call"): calls[i] = [x["name"], str(x.get("arguments", x.get("input", "")))]
        elif kind == "messages":
            for i, x in enumerate(e.get("content") or []) if e.get("type") == "message" else [(e["index"], e["content_block"])] if e.get("type") == "content_block_start" else []:
                if x["type"] == "text": said.append(x["text"])
                elif x["type"] == "tool_use": calls[i] = [x["name"], json.dumps(x["input"]) if x["input"] else ""]
            if e.get("type") == "content_block_delta":
                d = e["delta"]
                if d["type"] == "text_delta": said.append(d["text"])
                elif d["type"] == "input_json_delta" and e["index"] in calls: calls[e["index"]][1] += d["partial_json"]
        else:
            for c in e.get("choices") or []:
                d = c.get("delta") or c.get("message") or {}
                if d.get("content"): said.append(d["content"])
                for n, x in enumerate(d.get("tool_calls") or []):
                    f = x.get("function") or {}; at = calls.setdefault(x.get("index", n), ["", ""]); at[0] += f.get("name") or ""; at[1] += f.get("arguments") or ""
    return "".join(said), [tuple(c) for _, c in sorted(calls.items())]


def flow(lines):
    """-> what happened to what was found on its way to the model that does the work, as numbers and as a list of places."""
    n = collections.Counter(); first = {}; places = []; seen = set(); side = {}; tried = collections.Counter(); told = ""; before = None; sizes = []
    for k, l in enumerate(lines):
        kind, b = l["kind"], l["ask"]; b = json.loads(b) if isinstance(b, str) else b; about, tools, items = asked(kind, b); said, calls = answered(kind, l["got"])
        if not tools:
            # Somebody without tools: it reads, sums up or sorts for the one who works.
            text = "\n".join(t for w, _, t in items if w in ("user", "result")); n["requests of helpers"] += 1; n["bytes that helpers read"] += len(text)
            if said.strip(): side[said.strip()] = (k, text)
            continue
        n["requests"] += 1; n["tools"] = max(n["tools"], len(tools)); n["bytes about tools"] = max(n["bytes about tools"], len(json.dumps(tools, ensure_ascii=False))); n["bytes of instructions"] = max(n["bytes of instructions"], len(about)); sizes.append(len(json.dumps(b)))
        now = {}
        for w, i, t in items:
            seen |= facts(t)
            if w != "result": continue
            now[i] = t
            if i in first: continue
            first[i] = t; n["results"] += 1; n["bytes of results"] += len(t); n["results that failed"] += bool(BAD.match(t)); n["results that were cut"] += bool(CUT.search(t))
            if t.strip() in side:
                at, raw = side[t.strip()]; n["results retold by a helper"] += 1; n["bytes before that"] += len(raw); n["bytes after that"] += len(t)
                places.append({"request": k, "what": "retold", "from": len(raw), "to": len(t), "gone": sorted(facts(raw) - facts(t))[:12], "facts": len(facts(raw)), "kept": len(facts(raw) & facts(t))})
        for i, t in (before or {}).items():
            if i not in now: n["results taken away later"] += 1; places.append({"request": k, "what": "taken away", "from": len(t), "to": 0})
            elif len(now[i]) < len(t): n["results shortened later"] += 1; places.append({"request": k, "what": "shortened", "from": len(t), "to": len(now[i])})
        before = now
        for name, a in calls: n["calls"] += 1; tried[name, a] += 1; n["calls that compute"] += bool(SUMS.search(a))
        told = said or told
    # What only helpers saw. The one who works can't know that it exists.
    only = set().union(*(facts(raw) for _, raw in side.values())) - seen if side else set()
    n["facts that only helpers saw"] = len(only); n["facts the model saw"] = len(seen); n["the same call again"] = sum(v - 1 for v in tried.values()); n["bytes of the longest request"] = max(sizes, default=0)
    return {"numbers": dict(n), "places": places, "tools used": dict(collections.Counter(a for (a, _), v in tried.items() for _ in range(v)))}


def story(lines, most=300):
    """The same run to read: what is new in each request, and what came back."""
    seen = collections.Counter(); out = []
    for k, l in enumerate(lines):
        kind, b = l["kind"], l["ask"]; b = json.loads(b) if isinstance(b, str) else b; about, tools, items = asked(kind, b); said, calls = answered(kind, l["got"]); out.append(f"== {k}" + ("" if tools else f"  a helper: {about[-most:]}")); here = collections.Counter()
        for x in items:
            here[x] += 1
            if x[0] in ("agent", "call", "thought") or here[x] <= seen[x]: continue
            out.append(f"  < {x[0]} [{len(x[2])}] " + x[2][:most].replace("\n", " | "))
        seen |= here
        out += [f"  > {n} {a[:most * 2]}" for n, a in calls] + ([f"  > says: " + said[:most * 2].replace("\n", " | ")] if said else [])
    return "\n".join(out)
