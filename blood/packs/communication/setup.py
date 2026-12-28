#!/usr/bin/env python3
"""Puts a channel in, and takes it out again with all that it left. You run this yourself, never an agent.

    setup.py list                      which there are, and which of them you have
    setup.py add CHANNEL AGENT         asks for the keys, tries them, and says what comes next
    setup.py remove CHANNEL            its keys, its folder, its accounts in `people`, and what still waits to go out through it

`--service` with `add` has systemd keep it running. `--line "NAME VALUE"` puts a line into the channel's settings before it asks.
It writes into the home of your harness (~/.harness, or HARNESS_HOME). README.md has the rest."""
import argparse, os, re, shutil, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.dont_write_bytecode = True; sys.path.insert(0, HERE)
from gateway import held, secret, take_out
CHANNELS = {"discord": ("discord.py", "Discord"), "slack": ("slack.py", "Slack"), "matrix": ("matrix.py", "Matrix, without encryption"), "signal": ("signal_cli.py", "Signal, through signal-cli"),
            "whatsapp": ("whatsapp.py", "WhatsApp, with an address of yours"), "sms": ("sms.py", "text messages, through Twilio"), "googlechat": ("googlechat.py", "Google Chat")}

def unit(name): return os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "systemd/user", f"harness-{name}.service")
def systemctl(*words):
    try: return subprocess.run(["systemctl", "--user", *words], capture_output=True, text=True).returncode == 0
    except FileNotFoundError: return False
def ours(name):
    """The unit, if it is for this home. Another home may have one of its own."""
    try: return open(unit(name), encoding="utf-8").read() if f'"HARNESS_HOME={home}"' in open(unit(name), encoding="utf-8").read() else ""
    except OSError: return ""
def to(folder):
    try: return (re.findall(r"(?m)^to (\S+)", open(folder + "/settings", encoding="utf-8").read()) or ["nobody"])[0]
    except OSError: return ""

def list_():
    for name, (_, title) in CHANNELS.items():
        folder = f"{home}/channels/{name}"; agent = to(folder)
        print(f"{name:11} {title:36} {f'reaches {agent}, and ' + ('runs' if held(folder) else 'does not run') if agent else 'not here'}")

def add():
    folder = f"{home}/channels/{a.channel}"; script = f"{HERE}/{CHANNELS[a.channel][0]}"; new = not os.path.exists(folder)
    if not a.agent: raise SystemExit("Which agent do people reach there? setup.py add CHANNEL AGENT")
    if not os.path.isdir(f"{home}/agents/{a.agent}"): raise SystemExit(f"There is no {a.agent} in {home}.")
    if to(folder) not in ("", a.agent): raise SystemExit(f"People reach {to(folder)} through it already. Change `to` in {folder}/settings, or take it out first.")
    if new:
        os.makedirs(folder, 0o700); secret(folder + "/settings", f"# The agent that people reach here.\nto {a.agent}\n" + "".join(l + "\n" for l in a.line))
    r = subprocess.run([sys.executable, script, "setup"], env={**os.environ, "HARNESS_HOME": home}).returncode
    if r:
        # Stopped before there was a key. With one it is kept, so that you can go on.
        if new and not os.path.exists(folder + "/broker.settings"): take_out(home, a.channel)
        raise SystemExit(r)
    if a.service:
        text = subprocess.run([sys.executable, script, "unit"], env={**os.environ, "HARNESS_HOME": home}, capture_output=True, text=True, check=True).stdout
        if os.path.exists(unit(a.channel)) and not ours(a.channel): raise SystemExit(f"{unit(a.channel)} is for another home, and stays as it is.")
        os.makedirs(os.path.dirname(unit(a.channel)), exist_ok=True)
        with open(unit(a.channel), "w", encoding="utf-8") as f: f.write(text)
        print("systemd keeps it running." if systemctl("daemon-reload") and systemctl("enable", "--now", f"harness-{a.channel}") else f"systemd didn't take {unit(a.channel)}. Start it yourself: python3 {script}")
    else: print(f"Start it with: python3 {script}")
    print(f"While it runs, in another terminal: python3 {script} pair owner")

def remove():
    folder = f"{home}/channels/{a.channel}"; has = ours(a.channel)
    if not os.path.exists(folder) and not has: raise SystemExit(f"There is no {a.channel} in {home}.")
    print(f"This takes out {folder} with its keys, the {a.channel}: accounts in {home}/people, and what waits to go out there." + (f" And {unit(a.channel)}." if has else "")); print("Type yes:", end=" ", flush=True)
    if sys.stdin.readline().strip() != "yes": raise SystemExit("Nothing was changed.")
    if has: systemctl("disable", "--now", f"harness-{a.channel}"); os.remove(unit(a.channel)); systemctl("daemon-reload")
    if held(folder): raise SystemExit("It is still running. Stop it first, and then once more.")
    for line in take_out(home, a.channel): print("  " + line)
    print(f"Done. What was said stays in what your agent remembers. The key still works at the service until you end it there: README.md says where.")

p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("what", choices=["list", "add", "remove"]); p.add_argument("channel", nargs="?", choices=list(CHANNELS)); p.add_argument("agent", nargs="?")
p.add_argument("--service", action="store_true"); p.add_argument("--line", action="append", default=[])
if __name__ == "__main__":
    a = p.parse_args(); home = os.path.abspath(os.environ.get("HARNESS_HOME") or os.path.expanduser("~/.harness"))
    if not os.path.exists(home + "/settings"): raise SystemExit(f"There is no harness at {home}. Make one with `harness init`.")
    if a.what != "list" and not a.channel: raise SystemExit(f"Which one? {', '.join(CHANNELS)}")
    try: {"list": list_, "add": add, "remove": remove}[a.what]()
    except (KeyboardInterrupt, EOFError): raise SystemExit("\nStopped.")
