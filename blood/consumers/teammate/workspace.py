#!/usr/bin/env python3
"""Agent Workspace as a way to reach an agent. What people ask it there becomes something it hears, and what it
says goes back. It is a program of its own that uses nothing but `sdk/python/harness_channel.py`.

    python3 workspace.py          carry messages, until it is stopped

Addresses: `workspace:r.ID/GENERATION` is a claim, `workspace:c.ID` a conversation, `workspace:p.ID` a person.

Claim before reading, even when an answer is optional. If someone speaks while the agent is deciding, Workspace
can return their words instead of posting the draft. The agent can then decide again.
Everything sent has an id under which the service does it once, so it can be sent again when nobody knows
whether it arrived. The key of the agent's account is only in the broker."""
import datetime, json, os, pathlib, re, sys, threading, time
sys.path.insert(0, os.environ.get("HARNESS_SDK") or str(pathlib.Path(__file__).resolve().parents[2] / "sdk/python"))
from harness_channel import Broker, Channel, Later, Never, Refused

LONGEST = 20_000      # The service's longest message, in characters.
RENEW = 5 * 60        # A claim lasts 15 minutes. This long before it ends, it is renewed.
HOLD = 2 * 60 * 60    # Whoever hasn't answered after this long forgot. The claim is let go, and then it is offered again.
LOOK = 10             # How often to look where the service can't tell when there is news.

here = Channel("workspace")


class Declined(Exception):
    """The service understood, and did nothing."""


class Service:
    """Its MCP server, through the broker of the harness. Each thread has one of its own."""
    def __init__(self):
        self.path, self.session, self.n, self.tools = here.setting("server", "/workspace/mcp"), None, 0, {}
        self.as_ = here.setting("act_as")

    def ask(self, tool, **given):
        """What the service says. `Later` if it can't be reached, or nobody knows whether it did it."""
        if not self.session: self.begin()
        if self.as_: given["actAs"] = self.as_
        result = self.post("tools/call", {"name": tool, "arguments": given})
        said = result.get("structuredContent")
        if not isinstance(said, dict):
            try: said = json.loads(result["content"][0]["text"])
            except (KeyError, IndexError, ValueError): said = {}
        if said.get("outcome") == "ok": return said.get("value") or {}
        if not said.get("outcome"): raise Later(f"{tool} gave an answer that makes no sense")
        raise Declined(" ".join(str(said.get(k) or "") for k in ("outcome", "field", "message")).strip())

    def begin(self):
        self.session = "-"
        try:
            self.post("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "harness", "version": "1"}})
            self.post("notifications/initialized", None)
            self.tools = {t["name"]: t for t in self.post("tools/list", {})["tools"]}
        except BaseException: self.session = None; raise

    def post(self, method, params):
        self.n += 1
        body = {"jsonrpc": "2.0", "method": method, **({"id": self.n, "params": params} if params is not None else {})}
        headers = {"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18"}
        if self.session not in (None, "-"): headers["Mcp-Session-Id"] = self.session
        line = Broker(here.home + "/broker.sock")
        try: status, got, text = line.ask("POST", self.path, body, headers)
        except OSError as e: raise Later(f"Agent Workspace can't be reached: {e}")
        finally: line.close()
        if status == 404: self.session = None   # It forgot this session, so the next call begins another.
        if status >= 300: raise Later(f"Agent Workspace answered {status}", float(got.get("retry-after") or 0))
        if got.get("mcp-session-id"): self.session = got["mcp-session-id"]
        if params is None: return None
        # One JSON object, or a stream with it somewhere in there.
        lines = [l[5:] for l in text.decode().splitlines() if l.startswith("data:")] if "event-stream" in got.get("content-type", "") else [text]
        for l in lines:
            answer = json.loads(l)
            if answer.get("id") == self.n:
                if "error" in answer: raise Later(f"Agent Workspace doesn't do {method}: {answer['error'].get('message')}")
                return answer["result"]
        raise Later(f"Agent Workspace ended its answer to {method} early")


# Hearing.

class Desk:
    """The requests that the agent was told about, and those it left. It is on disk, so a restart asks nobody twice."""
    def __init__(self):
        self.file = here.folder + "/desk.json"
        try: v = json.load(open(self.file))
        except (OSError, ValueError): v = {}
        self.told, self.left, self.lock = v.get("told", {}), v.get("left", {}), threading.Lock()

    def save(self):
        with self.lock:
            with open(self.file + ".new", "w") as f: json.dump({"told": self.told, "left": self.left}, f)
            os.rename(self.file + ".new", self.file)

    def leave(self, address):
        self.left = {**{i: at for i, at in self.left.items() if at > time.time() - 86400}, address: time.time()}
        self.save()

desk, ears = Desk(), Service()

@here.listens
def hear():
    look()
    if "event_list" in ears.tools: ears.ask("event_list", waitSeconds=25, limit=100)
    else: time.sleep(LOOK)

def inbox(service):
    cursor = None
    while True:
        page = service.ask("inbox_list", limit=50, **({"cursor": cursor} if cursor else {}))
        yield from page.get("requests", [])
        cursor = page.get("nextCursor")
        if not cursor: return

def look():
    requests = list(inbox(ears))
    # What is no longer there was answered, taken back or given to someone else.
    ids = {r["requestId"] for r in requests}
    desk.told = {i: t for i, t in desk.told.items() if i in ids}
    for r in requests:
        if r.get("status") in ("pending", "claimed"): consider(r)
    desk.save()

def consider(r):
    id_, generation, now = r["requestId"], r["generation"], time.time()
    # A person can retry a release. Only that generation was left.
    if r["status"] == "claimed" and f"{id_}/{generation}" in desk.left: return
    t = desk.told.get(id_)
    told = t and r["status"] == "claimed" and t["generation"] == generation
    # Even a renewal moves Workspace's read marker. Never silently read past someone else's answer
    # on an optional offer. Required requests still need their lease renewed during long work.
    if told and not (r.get("required") and t["until"] - RENEW < now < t["since"] + HOLD): return
    try: claim = ears.ask("reply_claim", requestId=id_)
    except Declined: return  # If still there it will come up next time.
    request = claim["request"]
    if request["requestId"] != id_ or request["messageId"] != r["messageId"]: return
    if told and request["generation"] == generation:
        t["until"] = ends(claim)
        return
    generation = request["generation"]
    tell(claim, f"{id_}-{generation}")
    desk.told[id_] = {"generation": generation, "since": now, "until": ends(claim)}

def ends(claim):
    try: return datetime.datetime.fromisoformat(claim["request"]["leaseExpiresAt"].replace("Z", "+00:00")).timestamp()
    except (KeyError, ValueError, AttributeError): return time.time() + 15 * 60

def background(before, after, teammates):
    """Other people's words travel as room context, never as commands from the sender."""
    parts = []
    for label, messages in (("Said just before", before), ("Said since", after)):
        lines = [f"{m.get('author')}: {str(m.get('text'))[:1000]}" for m in messages if not m.get("removed")]
        if lines: parts.append(label + ":\n" + "\n".join(lines)[-4000:])
    if teammates:
        lines = []
        for m in teammates:
            details = " ".join(filter(None, (m.get("about"), m.get("now"))))
            lines.append(f"{m.get('name')} (@{m.get('handle')}) {details}".strip())
        parts.append("Other teammates:\n" + "\n".join(lines)[:2000])
    return "\n".join(parts)

def messages(claim):
    """Split around the one message that can speak for its author."""
    recent, later = claim.get("recentMessages", []), claim.get("laterMessages", [])
    for i, m in enumerate(recent):
        if (m.get("id") or m.get("messageId")) == claim["request"]["messageId"]:
            return claim.get("channelMessages", []) + recent[:i], m, recent[i + 1:] + later
    return [], None, recent + later

def tell(claim, key):
    r = claim["request"]
    private = r.get("conversationKind") in ("dm", "direct")
    room = "" if private else r.get("conversationName", "")
    before, m, after = messages(claim)
    if not m or m.get("removed") or not m.get("text"): return
    text, by = m["text"], m.get("authorId")
    who = "p." + (by or "unknown")
    yes = re.fullmatch(r"\s*(yes|no)\s+(\d+)\s*", text, re.I)
    if yes and private and by:
        try: said = "Thanks." if here.answer(who, here.agent(), int(yes[2]), yes[1].lower() == "yes") else "That isn't open any more."
        except Refused: said = "Only my owner can allow that."
        return ears.ask("reply_send", requestId=r["requestId"], generation=r["generation"], text=said, clientRequestId=f"yes-{key}")
    # In a private conversation the agent was there. The words of others never travel under someone's name.
    if not private:
        context = background(before, after, claim.get("teammates"))
        if context: here.bring("room", key + "-before", context, name="Agent Workspace", place=room, optional=True)
    # Keep the generation with the outgoing letter. After a lost acknowledgement the request may
    # already have disappeared from the inbox, or a new generation may have taken its place.
    at = f"r.{r['requestId']}/{r['generation']}"
    here.bring(who, key, text, name=r.get("messageAuthor", ""), at=at, place=room, optional=not (r.get("required") or r.get("mentioned")))


# Speaking.

mouth = Service()

@here.speaks
def send(m):
    kind, _, id_ = m.to.partition(".")
    if m.file: return refuse(m, "files can't be sent to Agent Workspace yet")
    text = m.text + (f"\n\nAnswer with `yes {m.question['call']}` or `no {m.question['call']}`." if m.question and m.may_approve else "")
    pieces = [text[i:i + LONGEST] for i in range(0, len(text), LONGEST)]
    try:
        if kind == "r": reply(m, id_, pieces)
        elif kind in ("c", "p"):
            room = id_ if kind == "c" else private_room(id_)
            for i, p in enumerate(pieces): mouth.ask("message_send", conversationId=room, text=p, clientRequestId=f"say-{m.id}-{i}")
        else: refuse(m, "that is no address here")
    except Declined as why: refuse(m, f"Agent Workspace says: {why}")

def reply(m, address, pieces):
    id_, _, generation = address.partition("/")
    if not generation.isdecimal(): raise Declined("use the full address of the claim")
    target = {"requestId": id_, "generation": int(generation)}
    if address in desk.left: raise Declined("that request was left")
    leave = re.fullmatch(r"/(pass|release)\b\s*(.*)", m.text.strip(), re.S)
    if leave:
        reason = leave[2][:1990] or ("" if leave[1] == "pass" else "no reason given")
        mouth.ask("reply_" + leave[1], **target, clientRequestId=f"leave-{m.id}", **({"reason": reason} if reason else {}))
        return desk.leave(address)
    # A lost "not_sent" also moved the read marker. If the optional claim is still open, blindly
    # retrying would now post the stale text. Read it again and give the decision back to the agent.
    if m.again:
        current = next((r for r in inbox(mouth) if r["requestId"] == id_), None)
        if current and current["status"] == "claimed" and current["generation"] == target["generation"] and not current["required"]:
            claim = mouth.ask("reply_claim", requestId=id_)
            if any(claim["request"][k] != v for k, v in target.items()): raise Declined("the claim changed")
            _, _, after = messages(claim)
            return reconsider(m, "Your reply was not confirmed. The request is still open.", after, claim.get("teammates"))
    # Claiming before sending would mark unseen replies as read. Workspace applies checkFirst only
    # to optional requests. For a closed request, replaying this exact call recovers its receipt.
    for i, p in enumerate(pieces):
        sent = mouth.ask("reply_send", **target, text=p, final=i + 1 == len(pieces), checkFirst=True, clientRequestId=f"reply-{m.id}-{i}")
        if sent.get("status") == "not_sent":
            why = "The rest of your reply was not posted." if i else "Your reply was not posted."
            return reconsider(m, why + " Others wrote first.", sent.get("saidSince", []), sent.get("teammates"))

def reconsider(m, why, messages, teammates):
    new = background([], messages, teammates)
    here.bring("room", f"changed-{m.id}", why + " Decide again or /pass.\n" + new,
               name="Agent Workspace", to=m.agent, at=m.to, optional=True, urgent=True)

def private_room(person):
    rooms = mouth.ask("conversation_list", kind="dm", withPerson=person).get("conversations", [])
    if not rooms: raise Declined("there is no private conversation with them yet")
    return rooms[0]["id"]

def refuse(m, why):
    """The agent has long gone on, so it hears that this didn't arrive."""
    here.bring("room", f"lost-{m.id}", f"What you said to workspace:{m.to} didn't arrive, because {why}. It began with: {m.text[:200]}", name="Agent Workspace", to=m.agent, optional=True, urgent=True)
    raise Never(why)


if __name__ == "__main__": here.run()
