#!/usr/bin/env python3
"""A mailbox of its own for an agent: people write to it, and it answers in the same thread.

    channels/mail/settings in the home:
        user ada@example.com
        imap imap.example.com
        smtp smtp.example.com
        password_file /home/you/.harness/mail.password      only you may read it
        verifier mx.example.com                             the name your mail server signs its checks with
        folder INBOX
        every 30                                            seconds between looks

    cp sdk/python/harness_channel.py consumers/mail/ && python3 consumers/mail/mail.py

Anyone can write any sender into a mail. So an account counts only if the receiving server says so in the
header `Authentication-Results`, under the name in `verifier`, with `dmarc=pass`. Without that, it is a
stranger's whatever it claims. Show the headers of a mail you got to see the name your server uses.
"""
import base64, email, email.policy, email.utils, html, imaplib, json, os, re, secrets, smtplib, sys, time
from email.message import EmailMessage
try: from harness_channel import Channel, Later, Never
except ImportError: sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../sdk/python")); from harness_channel import Channel, Later, Never

MOST_FILES = 20_000_000
box = Channel("mail")


def setting(name, default=None):
    value = box.setting(name, default)
    if value is None: raise SystemExit(f"{box.folder}/settings needs `{name}`. The start of {os.path.basename(__file__)} says what goes there.")
    return value


def password():
    path = setting("password_file")
    if os.stat(path).st_mode & 0o77: raise SystemExit(f"Others can read {path}. Put it right with: chmod 600 {path}")
    return open(path, encoding="utf-8").read().strip()


def place(name, port):
    host, _, given = setting(name).partition(":")
    return host, int(given or port)


def remembered():
    try: return json.load(open(box.folder + "/threads.json", encoding="utf-8"))
    except (OSError, ValueError): return {}


def remember(account, **more):
    all_ = remembered(); all_[account] = {**all_.get(account, {}), **more, "at": time.time()}
    all_ = dict(sorted(all_.items(), key=lambda kv: -kv[1]["at"])[:5000])
    with open(box.folder + "/threads.new", "w", encoding="utf-8") as f: json.dump(all_, f); f.flush(); os.fsync(f.fileno())
    os.rename(box.folder + "/threads.new", box.folder + "/threads.json")


# Hearing.

def proven(m, address):
    """Whether our own mail server found that the sender's domain stands behind this mail."""
    verifier = setting("verifier", "")
    for header in m.get_all("Authentication-Results") or []:
        # The first one is ours, because each server puts its own on top. One further down may be the sender's.
        who, _, checks = re.sub(r"\([^()]*\)", "", str(header)).partition(";")
        if who.split()[:1] != [verifier]: return False
        for check in checks.lower().split(";"):
            words = check.split()
            if words[:1] == ["dmarc=pass"]:
                domain = next((w[12:] for w in words if w.startswith("header.from=")), "")
                return bool(domain) and (address.split("@")[-1] == domain or address.endswith("." + domain))
        return False
    return False


def words_of(m):
    part = m.get_body(preferencelist=("plain", "html"))
    if part is None: return ""
    try: text = part.get_content()
    except (LookupError, UnicodeError): text = part.get_payload(decode=True).decode("utf-8", "replace")
    if part.get_content_type() == "text/html":
        text = re.sub(r"(?is)<(script|style|head)\b.*?</\1>", "", text)
        text = html.unescape(re.sub(r"<[^>]*>", "", re.sub(r"(?i)<(br|/p|/div|/tr|/h\d|/li)\b[^>]*>", "\n", text)))
    return re.sub(r"\n{3,}", "\n\n", text.replace("\r\n", "\n")).strip()


def files_of(m):
    out, left = [], MOST_FILES
    for part in m.iter_attachments():
        data = part.get_payload(decode=True) or b""; left -= len(data)
        if data and left >= 0: out.append({"name": part.get_filename() or "file", "data": base64.b64encode(data).decode()})
    return out


def take(raw, number):
    m = email.message_from_bytes(raw, policy=email.policy.default)
    name, address = email.utils.parseaddr(str(m.get("From", ""))); address = address.lower()
    if not re.fullmatch(r"[^\s@:/]+@[^\s@:/]+", address): return
    if address == setting("user").lower(): return   # Its own, or somebody who says so.
    sure = proven(m, address); account = address if sure else "unproven." + address
    text, subject = words_of(m), str(m.get("Subject", "")).strip()
    open_ = remembered().get(account, {}).get("questions", {})
    said = re.match(r"\s*(yes|no)\s+(\d{6})\b", text, re.I)
    if said and said[2] in open_:
        q = open_.pop(said[2]); box.answer(account, q["agent"], q["call"], said[1].lower() == "yes"); remember(account, questions=open_); return
    # A machine wrote it. An answer could go round for ever, and nobody would read it.
    machine = str(m.get("Auto-Submitted", "no")).lower() != "no" or str(m.get("Precedence", "")).lower() in ("bulk", "list", "junk") or m.get("List-Id") or not str(m.get("Return-Path", "<x>")).strip("<> ")
    if not machine: remember(account, last=str(m.get("Message-ID", "")), subject=subject, seen=(str(m.get("References", "")).split() + [str(m.get("Message-ID", ""))])[-10:])
    box.bring(account, str(m.get("Message-ID") or number), (f"Subject: {subject}\n\n" if subject else "") + text, name=name if sure else f"{name or address} (the sender isn't proven)", optional=bool(machine), files=files_of(m))


@box.listens
def hear():
    host, port = place("imap", 993)
    way = (imaplib.IMAP4 if setting("plain", "") == "yes" else imaplib.IMAP4_SSL)(host, port, timeout=60)
    try:
        way.login(setting("user"), password())
        while True:
            ok, _ = way.select(setting("folder", "INBOX"))
            if ok != "OK": raise OSError("there is no such folder")
            age = way.response("UIDVALIDITY")[1][0]
            for uid in way.uid("SEARCH", "UNSEEN")[1][0].split():
                got = way.uid("FETCH", uid, "(BODY.PEEK[])")[1]
                if got and isinstance(got[0], tuple): take(got[0][1], f"{age}-{uid.decode()}")
                # It is on the agent's disk now, so it may count as read.
                way.uid("STORE", uid, "+FLAGS", "(\\Seen)")
            time.sleep(float(setting("every", "30")))
    finally:
        try: way.logout()
        except (OSError, imaplib.IMAP4.error): pass


# Speaking.

@box.speaks
def send(message):
    me, before = setting("user"), remembered().get(message.to, {})
    to = message.to[9:] if message.to.startswith("unproven.") else message.to
    m, text = EmailMessage(), message.text
    if message.question:
        open_, asked = before.get("questions", {}), {"call": message.question["call"], "agent": message.agent}
        # Sent again after a crash, it is the same question.
        code = next((c for c, q in open_.items() if q == asked), f"{secrets.randbelow(1_000_000):06}")
        text += f"\n\nAnswer with\n\nyes {code}\n\nor\n\nno {code}" if message.may_approve else "\n\nYou can't allow it from this address."
        remember(message.to, questions=dict([*open_.items(), (code, asked)][-20:]))
    subject = before.get("subject") or "A message from " + message.agent
    m["Subject"] = subject if subject.lower().startswith("re:") or not before.get("last") else "Re: " + subject
    m["From"], m["To"], m["Date"] = email.utils.formataddr((message.agent, me)), to, email.utils.formatdate(localtime=True)
    # The same whenever this is sent again, so a mail program shows it once.
    m["Message-ID"] = f"<{re.sub('[^A-Za-z0-9.-]', '.', message.id)}@{me.split('@')[-1]}>"
    if before.get("last"): m["In-Reply-To"], m["References"] = before["last"], " ".join(before.get("seen") or [before["last"]])
    m.set_content(text or "See the file.")
    if message.file:
        kind, _, sub = (message.file.get("type") or "application/octet-stream").partition("/")
        m.add_attachment(open(message.file["path"], "rb").read(), maintype=kind, subtype=sub or "octet-stream", filename=message.file.get("name") or "file")
    host, port = place("smtp", 465)
    try:
        if setting("plain", "") == "yes": way = smtplib.SMTP(host, port, timeout=60)
        elif port == 587: way = smtplib.SMTP(host, port, timeout=60); way.starttls()
        else: way = smtplib.SMTP_SSL(host, port, timeout=60)
        with way: way.login(me, password()); way.send_message(m)
    except smtplib.SMTPRecipientsRefused as e:
        code, why = next(iter(e.recipients.values()))
        raise (Never if code >= 500 else Later)(why.decode("utf-8", "replace"))
    except smtplib.SMTPDataError as e: raise (Never if e.smtp_code >= 500 else Later)(str(e))


if __name__ == "__main__": box.run()
