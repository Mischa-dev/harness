"""NAME: a way for people there to reach an agent. The harness runs it in a sandbox, and the key stays outside."""
from harness_channel import Broker, Channel, Refused

channel, far, last = Channel(), Broker(), "0"


@channel.listens
def hear():
    """Waits for news, and brings it. Called again and again. What it brought may be forgotten over there."""
    global last
    for m in far.json("GET", f"/far/messages?after={last}")["messages"]:
        try: channel.bring(m["from"], m["id"], m["text"], name=m.get("name", ""))
        except Refused as e: channel.warn(f"message {m['id']}: {e}")  # It never will be taken, so the next has its turn.
        last = m["id"]


@channel.speaks
def send(message):
    """Comes back once it is there. The same `id` means the same message, so the other side can drop a second one."""
    far.json("POST", "/far/messages", {"to": message.to, "text": message.text or message.file["name"], "once": message.id})


channel.run()
