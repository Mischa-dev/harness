"""A loop of its own. It runs every turn in place of the agent's: the model works with the agent's tools, and before an
answer goes out another look is taken at it. It keeps the last few turns itself.

A turn may wait for days, for a yes or for a worker, and the harness may stop meanwhile. Then this function starts again
from its beginning and gets the same answers as before, up to where it was. So it is an ordinary function, as long as it
does the same again for the same answers: no time of its own, no chance, nothing kept in variables outside."""
from harness_part import part, section, loop, command, serve

part(about="Looks at every answer twice before you get it", needs={"model": True, "tools": ["*"]})
section("Before your answer goes out it is checked against the question. Say what you did, and what you didn't.")

KEEPS = 6   # turns
STEPS = 30  # calls of a model in one turn


@loop
def turn(turn, host):
    before = host.get("talk") or []
    talk = [m for said in before for m in ({"role": "user", "parts": [{"text": said["asked"]}]}, {"role": "agent", "parts": [{"text": said["answered"]}]})]
    talk.append(turn["text"])
    checked = False
    for _ in range(STEPS):
        reply = host.ask(talk, tools=True)
        talk.append(reply)
        if reply.calls:
            talk.append(host.run(reply.calls))
            continue
        if checked or reply.stop != "done": break
        checked = True
        said = host.ask(f"Question:\n{turn['text']}\n\nAnswer:\n{reply.text}\n\nDoes the answer leave out something the question asks for? "
                        "Say OK, or in one sentence what is missing.", system="You check answers.", max_output=200).text
        if said.strip().rstrip(".").upper() == "OK": break
        talk.append(f"Someone who checked your answer says: {said}\nAnswer again, in full.")
    host.set("talk", (before + [{"asked": turn["text"], "answered": reply.text}])[-KEEPS:])
    return reply.text


@command("fresh", "Forgets the last turns")
def fresh(words, host):
    host.remove("talk")
    return "Forgotten."


serve()
