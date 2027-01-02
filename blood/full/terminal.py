"""A terminal for tests: runs a program in a pseudo terminal, and knows what is on its screen. It
understands what a small xterm would, which is more than `chat` uses."""
import fcntl, os, pty, re, select, signal, struct, termios, time, unicodedata

def wide(c):
    if unicodedata.combining(c) or unicodedata.category(c) in ("Cf", "Mn"): return 0
    return 2 if unicodedata.east_asian_width(c) in "WF" else 1

class Terminal:
    def __init__(self, args, env, cols=80, rows=24):
        self.cols, self.rows = cols, rows
        self.above, self.grid, self.y, self.x = [], [self.blank() for _ in range(rows)], 0, 0
        self.raw, self.rest, self.hidden, self.modes = b"", "", False, set()
        self.trouble = []
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            try: os.execve(args[0], args, {"TERM": "xterm-256color", "LANG": "C.UTF-8", **env})
            finally: os._exit(127)
        self.size(cols, rows); self.before = termios.tcgetattr(self.fd); self.code = None
    def blank(self): return [" "] * self.cols
    def size(self, cols, rows): fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    def resize(self, cols, rows):
        """Like most terminals, it cuts rows that don't fit any more into two."""
        lines = [r for r in self.above + self.grid[:self.y + 1]]
        where, new = 0, []
        for i, r in enumerate(lines):
            text = "".join(r).rstrip() if i < len(lines) - 1 else "".join(r).rstrip().ljust(self.x)
            pieces = [text[k:k + cols] for k in range(0, max(len(text), 1), cols)]
            if i == len(lines) - 1: where = len(new) + self.x // cols; x = self.x % cols
            new += [list(p.ljust(cols)) for p in pieces]
        self.cols, self.rows = cols, rows
        top = max(0, len(new) - rows)
        self.above, self.grid = new[:top], new[top:]
        while len(self.grid) < rows: self.grid.append(self.blank())
        self.y, self.x = max(0, where - top), x
        self.size(cols, rows)
    # ---- What comes out of the program ----
    def pump(self, wait=0.02):
        """Reads what there is. False once the program has ended."""
        if not select.select([self.fd], [], [], wait)[0]: return True
        try: data = os.read(self.fd, 65536)
        except OSError: data = b""
        if not data: return False
        self.raw += data; self.take(data); return True
    def take(self, data):
        text = self.rest + data.decode("utf-8", "surrogateescape"); self.rest = ""; i = 0
        while i < len(text):
            c = text[i]
            if c == "\x1b":
                m = re.compile(r"\x1b(\[[0-?]*[ -/]*[@-~]|[^\[])").match(text, i)
                if not m: self.rest = text[i:]; return
                self.escape(m.group(0)); i = m.end(); continue
            i += 1
            if c == "\r": self.x = 0
            elif c == "\n": self.down()
            elif c == "\b": self.x = max(0, self.x - 1)
            elif ord(c) < 32 or 127 <= ord(c) < 160: self.trouble.append(repr(c))
            else:
                w = wide(c)
                if w == 0: self.grid[self.y][max(0, self.x - 1)] += c; continue
                if self.x + w > self.cols: self.x = 0; self.down()
                self.grid[self.y][self.x] = c
                if w == 2: self.grid[self.y][self.x + 1] = ""
                self.x += w
                # Here the cursor waits at the edge, and terminals differ in what it does next.
                if self.x == self.cols and "?2004" in self.modes: self.trouble.append("wrote in the last column")
    def down(self):
        if self.y == self.rows - 1: self.above.append(self.grid.pop(0)); self.grid.append(self.blank())
        else: self.y += 1
    def escape(self, s):
        kind, arg = s[-1], s[2:-1]
        if arg.startswith(("?", ">", "<")) or kind == "u":
            (self.modes.add if kind == "h" else self.modes.discard)(arg)
            return
        n = int(arg.split(";")[0] or 0) if re.fullmatch(r"[0-9;]*", arg) else 0
        if kind == "A":
            if self.y < (n or 1): self.trouble.append("up past the top")
            self.y = max(0, self.y - (n or 1))
        elif kind == "B": self.y = min(self.rows - 1, self.y + (n or 1))
        elif kind == "C": self.x = min(self.cols - 1, self.x + (n or 1))
        elif kind == "H": self.y = self.x = 0
        elif kind == "K": self.grid[self.y][self.x:] = [" "] * (self.cols - self.x)
        elif kind == "J":
            if n == 2: self.grid = [self.blank() for _ in range(self.rows)]
            else: self.grid[self.y][self.x:] = [" "] * (self.cols - self.x); self.grid[self.y + 1:] = [self.blank() for _ in range(self.rows - self.y - 1)]
        elif kind != "m": self.trouble.append(repr(s))
    # ---- What a person does ----
    def screen(self): return "\n".join("".join(r).rstrip() for r in self.grid).rstrip()
    def everything(self): return "\n".join("".join(r).rstrip() for r in self.above + self.grid).rstrip()
    def type(self, text): os.write(self.fd, text.encode())
    def until(self, what, patience=10):
        """Waits until these words are on the screen, or this function says so."""
        good = what if callable(what) else lambda: what in self.screen()
        end = time.time() + patience
        while not good():
            alive = self.pump()
            if not alive and not good() or time.time() > end: raise AssertionError(f"never came: {what!r}\n{self.everything()}\n---- {self.raw[-300:]!r}")
        return self
    def settle(self, quiet=0.15):
        """Until nothing more comes for a while."""
        n = -1
        while n != len(self.raw):
            n = len(self.raw); end = time.time() + quiet
            while time.time() < end and self.pump(quiet / 3): pass
        return self
    def wait(self, patience=10):
        """The exit code, once it has ended."""
        end = time.time() + patience
        while time.time() < end:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                while self.pump(0): pass
                self.code = os.waitstatus_to_exitcode(status); return self.code
            self.pump()
        raise AssertionError("it doesn't end\n" + self.everything())
    def is_restored(self): return termios.tcgetattr(self.fd) == self.before and not {"?2004", "?2026"} & self.modes
    def close(self):
        if self.code is None:
            try: os.kill(self.pid, signal.SIGKILL); os.waitpid(self.pid, 0)
            except (ProcessLookupError, ChildProcessError): pass
        os.close(self.fd)
