"""What Anthropic's newest models refuse, as far as their documents say it (December 2026), so that a harness which asks in an old way
is found out before anybody pays. The pretended model holds everybody to it who speaks `messages`.

- No `temperature`, `top_p` or `top_k`, no thinking with a budget and none that is switched off, and nobody may force a tool.
- The last word is the user's, and every call of a tool has its result in the very next message.
- A thought may only come back in the conversation that it was had in: the same instructions, the same tools, and the same messages
  before it. A tool that waits to be looked up (`defer_loading`) may come later. What doesn't count is where a cache begins, the order of the tools, a text as one block or as a string, and blanks around it."""
import json


def flat(messages):
    """The conversation as one list of (who, what), without what the check doesn't look at."""
    out = []
    for m in messages or []:
        c = m.get("content")
        for b in [{"type": "text", "text": c}] if isinstance(c, str) else c or []: out.append((m.get("role"), plain(b)))
    return [x for x in out if x[1] != {"type": "text", "text": ""}]


def plain(b):
    if isinstance(b, list): return [plain(x) for x in b]
    if not isinstance(b, dict): return b
    b = {k: plain(v) for k, v in b.items() if k != "cache_control"}
    if b.get("type") == "text": b["text"] = str(b.get("text", "")).strip()
    if b.get("type") == "tool_result" and isinstance(b.get("content"), str): b["content"] = [{"type": "text", "text": b["content"].strip()}]
    return b


def around(body):
    s = body.get("system") or ""; return [x["text"] for _, x in flat([{"role": "s", "content": s}]) if x.get("type") == "text"], {t.get("name"): {k: v for k, v in plain(t).items() if k not in ("defer_loading", "eager_input_streaming")} for t in body.get("tools") or []}


def later(body): return {t.get("name") for t in body.get("tools") or [] if t.get("defer_loading")}


class Thoughts:
    """The thoughts of one model, and in which conversation it had each of them."""
    def __init__(self): self.had = {}
    def new(self, body, n):
        self.had[f"thought-{n}"] = (around(body), flat(body.get("messages")), later(body)); return {"type": "thinking", "thinking": "", "signature": f"thought-{n}"}

    def wrong(self, body):
        """-> what the provider would say to this request, or None."""
        for k in ("temperature", "top_p", "top_k"):
            if k in body: return f"`{k}` is not supported for this model"
        t = body.get("thinking") or {}; c = (body.get("tool_choice") or {}).get("type")
        if "budget_tokens" in t or t.get("type") in ("enabled", "disabled"): return f"thinking.type `{t.get('type')}` is not supported for this model"
        if c in ("any", "tool"): return "tool_choice forces tool use, which is not supported for this model"
        ms = body.get("messages") or []
        if not ms or ms[-1].get("role") == "assistant": return "this model does not support assistant message prefill"
        blocks = lambda m, kind: [b for b in m.get("content") or [] if isinstance(b, dict) and b.get("type") == kind] if not isinstance(m.get("content"), str) else []
        for i, m in enumerate(ms):
            for b in blocks(m, "tool_use"):
                if i + 1 == len(ms) or b.get("id") not in [r.get("tool_use_id") for r in blocks(ms[i + 1], "tool_result")]: return f"messages.{i}: `tool_use` {b.get('id')} was found without a `tool_result` block immediately after"
        all_ = flat(ms); here = around(body); wait = later(body)
        for i, (_, b) in enumerate(all_):
            if b.get("type") != "thinking": continue
            was = self.had.get(b.get("signature"))
            if not was or b.get("thinking"): return "Invalid `signature` in `thinking` block"
            # Those that are only on one side and only waited there were never seen by the model.
            seen = lambda mine, its, waits: {k: v for k, v in mine.items() if k in its or k not in waits}
            what = "the instructions" if was[0][0] != here[0] else "the tools" if seen(was[0][1], here[1], was[2]) != seen(here[1], was[0][1], wait) else next((f"the {k + 1}. block" for k in range(max(i, len(was[1]))) if k >= i or k >= len(was[1]) or all_[k] != was[1][k]), None)
            if what: return f"Invalid `signature` in `thinking` block. The block is bound to a different conversation. Changed: {what}"
        return None


def refusal(why): return 400, "application/json", [json.dumps({"type": "error", "error": {"type": "invalid_request_error", "message": why}}).encode()]
