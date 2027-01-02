#!/usr/bin/env python3
"""A help desk inside a web shop: every customer has an agent, and no agent is a process.

    desk.py HOME DATABASE [PORT]

    POST /say      {"customer": "4711", "text": "where is my order?"}     -> {"said": [...]}
    GET  /waiting                                                         -> refunds that somebody has to decide
    POST /decide   {"customer": "4711", "id": 7, "yes": true}             -> {"said": [...]}

The agents are in the shop's own process, through `libharness.so`. A customer who isn't talking is a folder. The tools
are functions of the shop on the shop's own database, and each is bound to one customer: which one isn't an argument,
so no words can change it. What the agent may do by itself and what a person decides is said here, once, beside each
function, and it is the library that keeps to it.
"""
import http.server, json, os, pathlib, sqlite3, sys, threading
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "sdk/python"))
from harness_agent import Agent, Trouble

SHOP = """
create table if not exists orders (id integer primary key, customer text, what text, cents integer, state text);
create table if not exists refunds (key text primary key, order_id integer, why text);
create table if not exists waiting (customer text, id integer, what text, primary key (customer, id));
"""


class Desk:
    def __init__(self, home, database):
        self.home, self.database = str(home), str(database)
        self.locks, self.guard = {}, threading.Lock()
        with self.db() as db: db.executescript(SHOP)

    def db(self): return sqlite3.connect(self.database, timeout=30)

    def agent(self, customer):
        """The one who talks to this customer, with what it can do for them."""
        a = Agent(self.home, f"desk:{customer}")

        @a.tool("read")
        def orders():
            "What this customer ordered, with the state of each order."
            with self.db() as db: rows = db.execute("select id, what, cents, state from orders where customer = ?", (customer,)).fetchall()
            return "\n".join(f"{i}: {what}, {cents / 100:.2f}, {state}" for i, what, cents, state in rows) or "nothing yet"

        @a.tool("act", order={"type": "integer"}, address={"type": "string"})
        def change_address(order, address):
            "Send an order that hasn't left yet to another address."
            with self.db() as db:
                n = db.execute("update orders set state = ? where id = ? and customer = ? and state like 'packing%'", (f"packing, for {address}", order, customer)).rowcount
            return "changed" if n else "that order isn't theirs, or it has left already"

        @a.tool("ask", order={"type": "integer"}, why={"type": "string"})
        def refund(order, why, key):
            "Give the money for an order back. A person of the shop decides."
            with self.db() as db:
                if not db.execute("select 1 from orders where id = ? and customer = ?", (order, customer)).fetchone(): return "that order isn't theirs"
                # The key is the same if this call is ever made again, so nobody is paid twice.
                db.execute("insert or ignore into refunds values (?, ?, ?)", (f"{customer} {key}", order, why))
                db.execute("update orders set state = 'refunded' where id = ?", (order,))
            return "refunded"

        return a

    def talk(self, customer, **line):
        """One at a time for each customer, and everyone at once otherwise."""
        if not customer.isalnum(): raise Trouble("a customer has a number")
        with self.guard: lock = self.locks.setdefault(customer, threading.Lock())
        with lock: did = self.agent(customer)(**line)
        with self.db() as db:
            if "answer" in line: db.execute("delete from waiting where customer = ? and id = ?", (customer, line["answer"]))
            db.executemany("insert or ignore into waiting values (?, ?, ?)", [(customer, d["needs_yes"], f"{d['tool']} {d['with']}") for d in did if "needs_yes" in d])
        return [d["said"] for d in did if "said" in d]

    def waiting(self):
        with self.db() as db: return [{"customer": c, "id": i, "what": w} for c, i, w in db.execute("select * from waiting order by rowid")]


def serve(desk, port):
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_): pass
        def answer(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
        def do_GET(self): self.answer(200, desk.waiting()) if self.path == "/waiting" else self.answer(404, {})
        def do_POST(self):
            try:
                b = json.loads(self.rfile.read(int(self.headers["content-length"])))
                if self.path == "/say": self.answer(200, {"said": desk.talk(str(b["customer"]), say=str(b["text"]))})
                elif self.path == "/decide": self.answer(200, {"said": desk.talk(str(b["customer"]), answer=int(b["id"]), yes=b["yes"] is True)})
                else: self.answer(404, {})
            except (KeyError, ValueError, TypeError) as e: self.answer(400, {"error": str(e)})
            except Trouble as e: self.answer(503, {"error": str(e)})
    return http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    if len(sys.argv) < 3: sys.exit(__doc__)
    s = serve(Desk(*sys.argv[1:3]), int(sys.argv[3]) if len(sys.argv) > 3 else 8080)
    print(f"http://127.0.0.1:{s.server_address[1]}"); s.serve_forever()
