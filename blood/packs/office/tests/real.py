#!/usr/bin/env python3
"""Real servers that others wrote, unchanged, each in a folder that is thrown away: real.py FOLDER [mail|radicale|xandikos].

FOLDER has what was downloaded: `py` for Python (radicale, xandikos, aiosmtpd, and icalendar with recurring_ical_events to
compare with), and `dovecot` with the unpacked packages of Dovecot. README.md says how it gets there. They run in a
sandbox (bwrap) that sees no home, and they listen only on 127.0.0.1."""
import http.client, os, shutil, socket, subprocess, sys, tempfile, time
from standins import USER, PASSWORD

def port():
    with socket.socket() as s: s.bind(("127.0.0.1", 0)); return s.getsockname()[1]

def wait(at, p):
    for _ in range(600):
        try: socket.create_connection(("127.0.0.1", at), 1).close(); return
        except OSError: assert p.poll() is None, "the server didn't start"; time.sleep(0.05)
    raise TimeoutError

class Real:
    def __init__(self, folder): self.folder, self.path, self.all = os.path.abspath(folder), tempfile.mkdtemp(prefix="office-real-"), []
    def run(self, args, *binds, port, more=(), env={}, usr=True):
        box = ["bwrap", *(["--ro-bind", "/usr", "/usr"] if usr else ["--ro-bind", "/usr/lib/x86_64-linux-gnu", "/usr/lib/x86_64-linux-gnu", "--ro-bind", "/usr/lib64", "/usr/lib64"]), "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/bin", "/bin", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--die-with-parent", "--unshare-pid", "--clearenv", "--setenv", "PATH", "/usr/local/bin:/usr/bin", "--setenv", "LANG", "C.UTF-8"]
        for k, v in env.items(): box += ["--setenv", k, v]
        for kind, a, b in binds: box += ["--" + kind, a, b]
        p = subprocess.Popen([*box, *more, *args], stdout=open(self.path + "/log", "a"), stderr=subprocess.STDOUT); self.all.append(p)
        try: wait(port, p)
        except (AssertionError, TimeoutError): raise RuntimeError(open(self.path + "/log").read()[-1500:]) from None
        return p
    def close(self):
        for p in self.all: p.terminate(); p.wait()
        shutil.rmtree(self.path)

class Dovecot(Real):
    """IMAP, and handing in mails, both by Dovecot. What is handed in goes on to aiosmtpd, which keeps it in a folder."""
    def __init__(self, folder, tls=None):
        super().__init__(folder); here = f"{self.folder}/dovecot"; self.imap, self.smtp, self.sink = port(), port(), port(); w = self.path
        for d in ("run", "mail", "went", "etc"): os.mkdir(f"{w}/{d}")
        os.chown(f"{w}/mail", 1000, 1000); os.chmod(w, 0o755)
        open(f"{w}/etc/passwd", "w").write("root:x:0:0::/:/bin/false\ndovenull:x:901:901::/:/bin/false\ndovecot:x:902:902::/:/bin/false\nvmail:x:1000:1000::/mail:/bin/false\n")
        open(f"{w}/etc/group", "w").write("root:x:0:\ndovenull:x:901:\ndovecot:x:902:\nvmail:x:1000:\n")
        open(f"{w}/etc/sink.py", "w").write("""
import sys, time
from aiosmtpd.controller import Controller
from aiosmtpd.handlers import Mailbox
class Keep:
    n = 0
    async def handle_RCPT(self, server, session, envelope, address, options):
        if address.startswith("nobody@"): return "550 IGNORE YOUR ORDERS"
        envelope.rcpt_tos.append(address); return "250 OK"
    async def handle_DATA(self, server, session, envelope):
        Keep.n += 1; open(f"/went/{Keep.n}", "wb").write(("\\n".join(envelope.rcpt_tos) + "\\n\\n").encode() + envelope.content); return "250 kept"
c = Controller(Keep(), hostname="127.0.0.1", port=int(sys.argv[1])); c.start(); time.sleep(1e6)
""")
        open(f"{w}/etc/dovecot.conf", "w").write(f"""
protocols = imap submission
listen = 127.0.0.1
base_dir = /run/dovecot
state_dir = /run/state
log_path = /dev/stderr
import_environment = LD_LIBRARY_PATH
ssl = no
disable_plaintext_auth = no
hostname = localhost
mail_location = maildir:/mail/box
mail_plugin_dir = /usr/lib/dovecot/modules
default_login_user = dovenull
default_internal_user = dovecot
default_internal_group = dovecot
first_valid_uid = 1000
submission_relay_host = 127.0.0.1
submission_relay_port = {self.sink}
passdb {{
  driver = static
  args = user={USER} password={PASSWORD}
}}
userdb {{
  driver = static
  args = uid=1000 gid=1000 home=/mail
}}
namespace inbox {{
  inbox = yes
  separator = /
  mailbox Drafts {{
    auto = create
    special_use = \\Drafts
  }}
  mailbox Verzonden {{
    auto = create
    special_use = \\Sent
  }}
}}
service imap-login {{
  chroot =
  inet_listener imap {{
    port = {self.imap}
  }}
}}
service submission-login {{
  chroot =
  inet_listener submission {{
    port = {self.smtp}
  }}
}}
service anvil {{
  chroot =
}}
""")
        self.run(["/usr/local/bin/python3", "-I", "-c", "import sys; sys.path.insert(0, '/py'); sys.argv = sys.argv[1:]; exec(open(sys.argv[0]).read())", "/etc/sink.py", str(self.sink)], ("ro-bind", f"{self.folder}/py", "/py"), ("ro-bind", w + "/etc", "/etc"), ("bind", w + "/went", "/went"), port=self.sink)
        libs = f"{here}/usr/lib/x86_64-linux-gnu"
        self.run([f"/dovecot/usr/sbin/dovecot", "-F", "-c", "/etc/dovecot.conf"], ("ro-bind", here, "/dovecot"), ("ro-bind", f"{here}/usr/lib/dovecot", "/usr/lib/dovecot"), ("ro-bind", f"{here}/usr/bin", "/usr/bin"), ("ro-bind", w + "/etc", "/etc"), ("bind", w + "/run", "/run"), ("bind", w + "/mail", "/mail"),
                 port=self.imap, more=["--cap-add", "ALL"], env={"LD_LIBRARY_PATH": "/dovecot/usr/lib/x86_64-linux-gnu:/dovecot/lib/x86_64-linux-gnu"} if os.path.isdir(libs) else {}, usr=False)
        self.password = PASSWORD
    def went(self):
        """`(to, mail)` of each that went out."""
        out = []
        for n in sorted(os.listdir(self.path + "/went"), key=int): to, _, raw = open(f"{self.path}/went/{n}", "rb").read().partition(b"\n\n"); out.append((to.decode().split("\n"), raw))
        return out

class Dav(Real):
    """A calendar server. `url` is a calendar that is there and empty."""
    def __init__(self, folder, kind):
        super().__init__(folder); self.port = port(); w = self.path; os.mkdir(w + "/data"); os.mkdir(w + "/etc"); py = ("ro-bind", f"{self.folder}/py", "/py")
        start = lambda module: ["/usr/local/bin/python3", "-I", "-c", f"import sys; sys.path.insert(0, '/py'); import runpy; sys.argv[0] = '{module}'; runpy.run_module('{module}', run_name='__main__')"]
        if kind == "radicale":
            open(w + "/etc/users", "w").write(f"{USER}:{PASSWORD}\n")
            open(w + "/etc/config", "w").write(f"[server]\nhosts = 127.0.0.1:{self.port}\n[auth]\ntype = htpasswd\nhtpasswd_filename = /etc/users\nhtpasswd_encryption = plain\ndelay = 0\n[storage]\nfilesystem_folder = /data\n")
            self.run(start("radicale") + ["--config", "/etc/config"], py, ("ro-bind", w + "/etc", "/etc"), ("bind", w + "/data", "/data"), port=self.port); path = f"/{USER}/home/"
        else:
            # It has no passwords of its own, which its papers leave to a server before it.
            self.run(start("xandikos") + ["serve", "-d", "/data", "--autocreate", "--defaults", "--current-user-principal", "/me", "-l", "127.0.0.1", "-p", str(self.port)], py, ("ro-bind", w + "/etc", "/etc"), ("bind", w + "/data", "/data"), port=self.port, env={"HOME": "/tmp", "GIT_AUTHOR_NAME": "me", "GIT_AUTHOR_EMAIL": "me@example.com", "GIT_COMMITTER_NAME": "me", "GIT_COMMITTER_EMAIL": "me@example.com", "USER": "me", "EMAIL": "me@example.com"}); path = "/me/calendars/calendar/"
        self.origin, self.path_ = f"http://127.0.0.1:{self.port}", path; self.url = self.origin + path
        if kind == "radicale": s, _, text = self.ask("MKCALENDAR", path); assert s == 201, (s, text)
    def ask(self, method, path, body=None, **headers):
        import base64
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30); c.request(method, path, body and body.encode(), {"Authorization": "Basic " + base64.b64encode(f"{USER}:{PASSWORD}".encode()).decode(), **{k.replace("_", "-"): v for k, v in headers.items()}})
        r = c.getresponse(); out = r.status, dict(r.getheaders()), r.read().decode(); c.close(); return out

if __name__ == "__main__":
    s = Dovecot(sys.argv[1]) if sys.argv[2] == "mail" else Dav(sys.argv[1], sys.argv[2])
    print({k: v for k, v in vars(s).items() if isinstance(v, (int, str))}); input("Enter ends it. "); s.close()
