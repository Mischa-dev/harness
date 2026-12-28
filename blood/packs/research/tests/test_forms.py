#!/usr/bin/env python3
"""What may go, what waits for a yes and how it is put, without a browser. And which addresses the gate lets anyone reach."""
import os, socket, ssl, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.dirname(HERE) + "/servers", os.path.dirname(HERE)]; sys.dont_write_bytecode = True
import forms, gate, setup
from forms import Asked, decide

SITES = [gate.Site(l) for l in ("https://shop.example lets /count", "https://find.example searches", "*.team.example", "http://10.0.0.5:8080 private")]
FORM = "application/x-www-form-urlencoded"


class Forms(unittest.TestCase):
    def test_what_goes_and_what_waits(self):
        typed = ["Sam Doe", "42"]
        for want, a, acting in (
            ("go", Asked("GET", "https://shop.example/", top=True), True), ("hold", Asked("POST", "https://shop.example/buy", top=True), True), ("itself", Asked("POST", "https://shop.example/buy"), False), ("hold", Asked("DELETE", "https://shop.example/x"), True), ("hold", Asked("PUT", "https://a.team.example/x"), True),
            ("go", Asked("POST", "https://shop.example/count"), False), ("go", Asked("POST", "https://shop.example/count/1"), True), ("hold", Asked("POST", "https://shop.example/counter"), True), ("hold", Asked("POST", "https://shop.example/count/../buy"), True), ("hold", Asked("POST", "https://shop.example/count/%2e%2e/buy"), True),
            ("hold", Asked("GET", "https://shop.example/?q=lamp", top=True, form=True), True), ("go", Asked("GET", "https://find.example/?q=lamp", top=True, form=True), True), ("hold", Asked("POST", "https://find.example/"), True), ("hold", Asked("GET", "https://shop.example/x?who=sam+doe"), True), ("hold", Asked("GET", "https://shop.example/x/Sam%20Doe"), True), ("go", Asked("GET", "https://shop.example/x?n=42"), True),
            ("elsewhere", Asked("GET", "https://evil.example/", top=True), True), ("elsewhere", Asked("GET", "http://shop.example/", top=True), True), ("elsewhere", Asked("GET", "https://shop.example:444/", top=True), True), ("elsewhere", Asked("GET", "https://team.example/", top=True), True), ("elsewhere", Asked("GET", "https://shop.example.evil.example/", top=True), True), ("elsewhere", Asked("GET", "https://xteam.example/", top=True), True), ("elsewhere", Asked("POST", "https://evil.example/", top=True), True),
            ("go", Asked("GET", "https://cdn.example/a.js"), True), ("other", Asked("POST", "https://cdn.example/a"), True), ("other", Asked("GET", "https://cdn.example/a?x=Sam%20Doe"), False), ("other", Asked("GET", "https://cdn.example/a?x=1", form=True), True), ("odd", Asked("GET", "file:///etc/passwd", top=True), True), ("odd", Asked("GET", "ftp://shop.example/"), True), ("odd", Asked("GET", "https://bo@shop.example/", top=True), True)): self.assertEqual(decide(a, SITES, True, acting, typed), want, (a, acting))
        self.assertEqual(decide(Asked("GET", "https://cdn.example/a.js"), SITES, False, True, []), "other")
        # A server's name and what a script writes into the headers go out too. A name that was asked before tells nothing new.
        for want, a, known in (("other", Asked("GET", "https://porto42.evil.example/x.png"), ()), ("other", Asked("OPTIONS", "https://porto42.evil.example/x"), ()), ("go", Asked("OPTIONS", "https://cdn.example/x"), ()), ("go", Asked("GET", "https://porto42.cdn.example/x.png"), {"porto42.cdn.example"}), ("other", Asked("GET", "https://cdn.example/x", headers="*/* Porto42"), {"cdn.example"}), ("other", Asked("GET", "https://cdn.example/x", headers="https://shop.example/?c=porto42"), ()), ("go", Asked("GET", "https://shop.example/porto", headers="Porto42"), ())): self.assertEqual(decide(a, SITES, True, False, ["Porto42"], known), want, a)

    def test_what_is_sent_is_read_in_each_form(self):
        self.assertEqual(forms.fields(Asked("POST", "https://a.example/", type=FORM, body=b"a=1&b=&c=x+y%21")), [("a", "1"), ("b", ""), ("c", "x y!")]); self.assertEqual(forms.fields(Asked("POST", "https://a.example/", type="application/json", body=b'{"a":{"b":[1,true]},"c":null}')), [("a.b 1", "1"), ("a.b 2", "true"), ("c", "null")])
        m = b'--X\r\nContent-Disposition: form-data; name="note"\r\n\r\nhi\r\n--X\r\nContent-Disposition: form-data; name="f"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nabc\r\n--X--\r\n'; self.assertEqual(forms.fields(Asked("POST", "https://a.example/", type="multipart/form-data; boundary=X", body=m)), [("note", "hi"), ("f", "the file a.txt, 3 bytes")]); self.assertIsNone(forms.fields(Asked("POST", "https://a.example/", type="application/x-protobuf", body=b"\x00\x01")))
        self.assertEqual(forms.mark(Asked("POST", "https://a.example/", type="multipart/form-data; boundary=X", body=m)), forms.mark(Asked("POST", "https://a.example/", type="multipart/form-data; boundary=YY", body=m.replace(b"--X", b"--YY"))))
        j = lambda b, t="application/json": Asked("POST", "https://a.example/", type=t, body=b); self.assertEqual(forms.fields(j(b'{"a":1.10,"b":{"c":1,"c":2},"d":{}}')), [("a", "1.10"), ("b.c", "1"), ("b.c", "2"), ("d", "{}")])
        all_ = [j(b'{"a":1}'), j(b'{"a":"1"}'), j(b'{"a":1,"a":1}'), j(b'{"a": 1}'), j(b'{"a":1}', "text/plain"), j(b"--1\r\n\r\n34\r\n--1--", "multipart/form-data; boundary=1"), j(b"--1\r\n\r\n134\r\n--1--", "multipart/form-data; boundary=1"), j(b"--1\r\n\r\n--134\r\n--1--", "multipart/form-data; boundary=1")]; self.assertEqual(len({forms.mark(x) for x in all_}), len(all_))
        a = Asked("POST", "https://a.example/x", type=FORM, body=b"a=1"); self.assertEqual(len({forms.mark(x) for x in (a, Asked("POST", "https://a.example/y", type=FORM, body=b"a=1"), Asked("PUT", "https://a.example/x", type=FORM, body=b"a=1"), Asked("POST", "https://a.example/x", type=FORM, body=b"a=2"), Asked("POST", "https://a.example/x?z", type=FORM, body=b"a=1"))}), 5)

    def test_how_it_is_put_to_the_owner(self):
        hidden = "".join(chr(0xE0000 + ord(c)) for c in "buy"); a = Asked("POST", "https://shop.example/buy?ref=7", type=FORM, body=("name=Sam&note=" + "x" * 900 + "&csrf=" + "a1" * 20 + "&trick=ok%0A%0AYour+agent+filled+in:%0A++amount:+1&empty=").encode())
        said = forms.shows(a, [("Name", "Sam"), ("City", "Porto")], "Buy\u202e now" + hidden, "Shop", (), "BEFORE")
        self.assertTrue(said.startswith("BEFORE\nIt goes to https://shop.example\nPOST /buy?ref=7\nThe button says: “Buy now”")); self.assertIn("  name: Sam", said); self.assertIn("(900 letters)", said); self.assertIn("csrf: 40 letters that look like a token", said); self.assertIn("  trick: ok Your agent filled in: amount: 1", said); self.assertIn("Left empty: empty", said); self.assertIn("isn't in there as it was written:\n  City: Porto", said)
        many = forms.shows(Asked("POST", "https://shop.example/", type=FORM, body="&".join(f"f{i}=v{i}" for i in range(200)).encode()), []); self.assertIn("AND 140 MORE", many); self.assertLess(len(many), 4_000); self.assertIn("in a form of its own, 2 bytes", forms.shows(Asked("POST", "https://shop.example/", body=b"\x00\x01"), []))

    def test_only_public_addresses(self):
        for ip in ("127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "fe80::1", "fc00::1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "2002:a00:1::", "2001:db8::1", "::"): self.assertFalse(gate.public(ip), ip)
        for ip in ("8.8.8.8", "1.1.1.1", "2606:4700::1111"): self.assertTrue(gate.public(ip), ip)
        for bad in ("file:///x", "https://a.example/path", "https://u@a.example", "*", "*.com", "a b", "https://a.example letz /x", "https://a.example:x"): self.assertRaises(gate.No, gate.Site, bad)

    def test_a_name_with_one_private_address_is_refused(self):
        real = socket.getaddrinfo
        try:
            gate.socket.getaddrinfo = lambda h, p, **_: [(2, 1, 6, "", (ip, p)) for ip in ("8.8.8.8", "10.0.0.1")]
            with self.assertRaisesRegex(gate.No, "private network"): gate.connect("two.example", 443)
        finally: gate.socket.getaddrinfo = real

    def test_the_gate(self):
        """A line of its own, which is how a WebSocket or WebRTC would leave, isn't given a way out. A request of a page is."""
        def hello(*alpn):
            c = ssl.create_default_context(); out = ssl.MemoryBIO()
            if alpn: c.set_alpn_protocols(list(alpn))
            t = c.wrap_bio(ssl.MemoryBIO(), out, server_hostname="shop.example")
            try: t.do_handshake()
            except ssl.SSLWantReadError: return out.read()
        self.assertEqual(gate.offers(hello("h2", "http/1.1")), [b"h2", b"http/1.1"]); self.assertEqual(gate.offers(hello("http/1.1")), [b"http/1.1"]); self.assertEqual(gate.offers(hello()), []); self.assertIsNone(gate.offers(b"SSH-2.0"))
        there = socket.create_server(("127.0.0.1", 0)); there.settimeout(1); port = there.getsockname()[1]; self.addCleanup(there.close)
        with tempfile.TemporaryDirectory() as d:
            g = gate.Gate(d + "/gate", lambda: ([gate.Site(f"https://shop.localhost:{port} private"), gate.Site("http://plain.localhost:1 private")], True)); self.addCleanup(g.close)
            def ask(first, then=b""):
                c = socket.socket(socket.AF_UNIX); c.settimeout(3); c.connect(d + "/gate"); c.sendall(first); got = c.recv(200)
                if then: c.sendall(then)
                return c, got
            for target in ("127.0.0.1:%d" % port, "plain.localhost:1", "localhost:22", "10.0.0.1:443", "evil.example:22"): c, got = ask(f"CONNECT {target} HTTP/1.1\r\n\r\n".encode()); self.assertNotIn(b" 200 ", got, target); c.close()
            c, got = ask(f"GET http://127.0.0.1:{port}/ HTTP/1.1\r\n\r\n".encode()); self.assertNotIn(b" 200 ", got); c.close()
            told = gate.Gate(d + "/told", lambda: ([], True), lambda host: "sam" in host); self.addCleanup(told.close); c = socket.socket(socket.AF_UNIX); c.settimeout(3); c.connect(d + "/told"); c.sendall(b"CONNECT sam.localhost:443 HTTP/1.1\r\n\r\n"); self.assertIn(b" 403 ", c.recv(200)); c.close()
            for alpn, goes in ((("h2", "http/1.1"), True), (("http/1.1",), False), ((), False)):
                c, got = ask(f"CONNECT shop.localhost:{port} HTTP/1.1\r\n\r\n".encode(), hello(*alpn)); self.assertIn(b" 200 ", got); s, _ = there.accept(); s.settimeout(2); self.assertEqual(bool(s.recv(100)), goes, alpn); s.close(); c.close()

    def test_cookies_of_other_browsers(self):
        text = "# Netscape HTTP Cookie File\n.shop.example\tTRUE\t/\tTRUE\t1999999999\tsid\tabc\n#HttpOnly_shop.example\tFALSE\t/\tFALSE\t0\tk\tv\n"; a, b = setup.cookies(text); self.assertEqual((a["domain"], a["secure"], a["expires"], b["httpOnly"]), (".shop.example", True, 1999999999.0, True)); self.assertNotIn("expires", b)
        self.assertEqual(setup.cookies('[{"name":"a","value":"b","domain":"x.example","sameSite":"no_restriction","expirationDate":5.5}]'), [{"name": "a", "value": "b", "domain": "x.example", "expires": 5.5}])


if __name__ == "__main__": unittest.main()
