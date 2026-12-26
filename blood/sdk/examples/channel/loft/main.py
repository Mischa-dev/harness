"""Letters on Loft. It keeps the number of the last one it brought, so a letter is asked for once, and Loft drops a second one with the same `once`."""
import os, re
from harness_channel import Broker, Channel, Refused

channel, loft = Channel(), Broker()
heard = os.path.join(channel.folder, "heard")


def last():
    try: return int(open(heard).read())
    except (OSError, ValueError): return 0


@channel.listens
def hear():
    for letter in loft.json("GET", f"/loft/letters?after={last()}&wait=20")["letters"]:
        word = re.fullmatch(r"\s*(yes|no) (\d+)\s*", letter["text"], re.I)
        try:
            if word: channel.answer(letter["from"], None, int(word[2]), word[1].lower() == "yes")
            else: channel.bring(letter["from"], letter["n"], letter["text"], name=letter.get("calls", ""), files=letter.get("files", ()))
        except Refused as e: channel.warn(f"letter {letter['n']} wasn't taken: {e}")  # It never will be, so the next has its turn.
        with open(heard + ".new", "w") as f: f.write(str(letter["n"]))
        os.replace(heard + ".new", heard)


@channel.speaks
def send(message):
    text = message.text or f"(the file {message.file['name']}, {message.file['size']} bytes)"
    if message.question: text += f"\nAnswer: yes {message.question['call']}, or: no {message.question['call']}"
    loft.json("POST", "/loft/letters", {"to": message.to, "text": text, "once": message.id})


channel.run()
