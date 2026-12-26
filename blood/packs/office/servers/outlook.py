"""The mail of Outlook and Microsoft 365 over Microsoft Graph v1.0, with the key of `harness sign in microsoft --change`. As gmail.py, and
with what that has. The key stays with the broker here too.

What it goes by was read on 26 December 2026 in github.com/microsoftgraph/microsoft-graph-docs-contrib: api-reference/v1.0, and in
concepts outlook-immutable-id.md, outlook-send-mime-message.md and search-query-parameter.md. ../README.md says what is only believed."""
import base64, datetime, re, time, urllib.parse
import gmail, mail
from gmail import MARK
from mail import No, again_if_cut

SHOWN = "id,from,toRecipients,subject,receivedDateTime,isRead,internetMessageId"
FOLDERS = {"inbox": "inbox", "sent": "sentitems", "drafts": "drafts", "trash": "deleteditems", "spam": "junkemail", "archive": "archive"}
AGAIN = "Your owner has to type `harness sign in microsoft --change`"


class Box(gmail.Box):
    ROUTE, ROOT = "microsoft", "/v1.0/me/"
    def ask(self, method, path, body=None, raw=False, headers={}, **query):
        path += "?" + "&".join(f"${k}={urllib.parse.quote(str(v), safe=',:')}" for k, v in query.items()) if query else ""
        for wait in (*gmail.WAITS, None):
            # With this a mail keeps its number when it is moved, and also when it is sent.
            status, got = self.once(method, path, body, raw, **{"Prefer": 'IdType="ImmutableId"', **headers})
            if status != 429: break
            if wait is None: raise No("Outlook says that this was too much at once, so it did nothing. Try again in some minutes")
            time.sleep(wait)
        if 200 <= status < 300: return got
        if status == 404 and isinstance(got.get("error"), dict): return None
        if status in (401, 404): raise No(f"Microsoft doesn't let us in: the sign-in there is over, or was taken back. {AGAIN}, and then `harness restart`")
        if status == 403: raise No(f"Microsoft refused it. The sign-in may be only good for reading. Then {AGAIN[0].lower() + AGAIN[1:]}")
        if status >= 500: raise ConnectionError
        raise No("Outlook refused that")
    def pages(self, path, **query):
        """All that fits, a page at a time."""
        more = {}
        for _ in range(20):
            got = self.ask("GET", path, **query) or {}; yield from (x for x in got.get("value") or () if isinstance(x, dict) and x.get("id"))
            if not got.get("@odata.nextLink"): return
            # Only what it asks for next is taken from there, and never where to.
            path, query = path.partition("?")[0] + "?" + str(got["@odata.nextLink"]).partition("?")[2], {}
            if not re.fullmatch(r"[!-\"$-~]+", path): return


def plain(id):
    if not re.fullmatch(r"[A-Za-z0-9_=-]+", id): raise No("Outlook has a name for this that can't be used here")
    return id

def person(x):
    e = (x or {}).get("emailAddress") or {}; name, at = e.get("name"), e.get("address") or "nobody"; return f"{name} <{at}>" if name and name != at else at
def moment(text): return datetime.datetime.fromisoformat(re.sub(r"(\.\d{1,6})\d*", r"\1", text).replace("Z", "+00:00"))


class Reader(mail.Reader):
    def __init__(self, settings): super().__init__(settings); self.box = Box(settings)
    def folder(self, name):
        if name.lower() == "all": return "messages"
        if at := FOLDERS.get(name.lower()): return f"mailFolders/{at}/messages"
        own = list(self.box.pages("mailFolders", select="id,displayName", top=100))
        for x in own:
            if str(x.get("displayName")).lower() == name.lower(): return f"mailFolders/{plain(x['id'])}/messages"
        raise No("there is no such folder. They are: " + ", ".join(["all", *FOLDERS, *(str(x.get("displayName")) for x in own)]))
    def search(self, words="", folder="INBOX", since="", before="", unread=False, most=10, **more):
        try: first, last = (d and datetime.datetime.fromisoformat(d + "T00:00").replace(tzinfo=self.s.zone()).astimezone(datetime.timezone.utc) for d in (since, before))
        except ValueError: raise No("a day looks like 2026-05-31")
        # Single words in small letters, and nothing between them, so that none is taken for an order to the search.
        apart = lambda text: [w for w in (w.strip(".-+'") for w in re.findall(r"[\w@.+'-]+", str(text).lower())) if w]
        look = [f"{k}:{w}" for k in ("from", "to", "subject") if more.get(k) for w in apart(more[k])] + apart(words); most = max(1, min(int(most), 30))
        # It gives those with the words by when they were sent, and takes no days beside them. So those are looked at here.
        if look: query = {"search": '"' + " AND ".join(look) + '"'}
        else: query = {"filter": " and ".join([f"receivedDateTime ge {(first or datetime.datetime(1990, 1, 1)).strftime('%Y-%m-%dT%H:%M:%SZ')}", *([f"receivedDateTime lt {last.strftime('%Y-%m-%dT%H:%M:%SZ')}"] if last else []), *(["isRead eq false"] if unread else [])]), "orderby": "receivedDateTime desc"}
        found = []
        for x in self.box.pages(self.folder(folder), select=SHOWN, top=50, **query):
            at = moment(x["receivedDateTime"])
            if (not first or at >= first) and (not last or at < last) and not (unread and x.get("isRead")): found.append((x, at))
            if len(found) > most: break
        rest = len(found) > most; found = found[:most]
        if not found: return "No mail fits."
        out = [(n, {"From": person(x.get("from")), "To": ", ".join(person(p) for p in x.get("toRecipients") or ()), "Subject": x.get("subject") or "", "Message-ID": x.get("internetMessageId") or ""}, lambda at=at: at, not x.get("isRead"), 0) for n, (x, at) in zip(self.box.number([x["id"] for x, _ in found]), found)]
        return ("These are the newest that fit, and there are more." if rest else f"{len(out)} fit.") + self.listed(out, folder.upper() != "INBOX")
    def read(self, mail, folder="INBOX", file=0, **more):
        raw = self.box.ask("GET", f"messages/{plain(self.box.id(mail))}/$value", raw=True)
        if not raw: raise No(f"there is no mail {mail} any more")
        return self.shown(mail, raw, file, more)


class Writer(gmail.Writer):
    """As at Gmail: first a draft, and then that is sent. Here it keeps its number, and says itself whether it is still a draft. But Outlook
    only takes it in and sends it later, and doesn't say what it is until then. So a draft that is still there proves nothing."""
    SURE = False
    def __init__(self, settings): super().__init__(settings); self.box = Box(settings)
    def answered(self, n):
        got = self.box.ask("GET", "messages/" + plain(self.box.id(n)), select="id,internetMessageId,internetMessageHeaders")
        if not got: raise No(f"there is no mail {n} any more, so it can't be answered. Search again, or leave out `answers`")
        return {"Message-ID": got.get("internetMessageId") or "", "References": " ".join(str(h.get("value")) for h in got.get("internetMessageHeaders") or () if str(h.get("name")).lower() == "references")}
    def make(self, m):
        got = self.box.ask("POST", "messages", base64.b64encode(m.as_bytes()), headers={"Content-Type": "text/plain"})
        if not got: raise No("Outlook refused that")
        return f"draft={plain(str(got['id']))}/{re.sub(r'[^!-.0-~]', '_', str(got.get('changeKey')))}"
    def there(self, state): return self.box.ask("GET", "messages/" + state[6:].split("/")[0], select="id,isDraft,changeKey")
    def marked(self, label, mid):
        for i, x in enumerate(self.box.pages("mailFolders/drafts/messages", select="id,internetMessageId,internetMessageHeaders", top=25)):
            if x.get("internetMessageId") == mid or any(h.get("name") == MARK and h.get("value") == mid[1:41] for h in x.get("internetMessageHeaders") or ()): return True
            if i == 24: return False
    def is_draft(self, state): x = self.there(state); return bool(x and x.get("isDraft"))
    def hand(self, state): return self.box.ask("POST", f"messages/{state[6:].split('/')[0]}/send", b"", headers={"Content-Type": "text/plain"}) is not None
    def went(self, state, mid):
        """It takes a while there until a mail is among those that were sent."""
        end = time.time() + float(self.s.get("look_for", "8"))
        while True:
            try:
                x = self.there(state)
                if x and x.get("isDraft") is False: return True
            except (No, ConnectionError): pass
            if time.time() >= end: return False
            time.sleep(0.5)
    def withdrawn(self, state):
        x = self.there(state)
        if not x or not x.get("isDraft"): return False
        return re.sub(r"[^!-.0-~]", "_", str(x.get("changeKey"))) != state.split("/")[1] or self.box.ask("DELETE", "messages/" + state[6:].split("/")[0]) is not None
