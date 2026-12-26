#!/usr/bin/env python3
"""Gives git a key, for the one address it is for and no other. Git asks this itself: key.py FILE URL get"""
import sys, urllib.parse
file, url, what = sys.argv[1:4]
asked = dict(l.rstrip("\n").partition("=")[::2] for l in sys.stdin if "=" in l); u = urllib.parse.urlsplit(url)
if what == "get" and asked.get("protocol") == u.scheme and asked.get("host") == u.netloc.rsplit("@", 1)[-1]:
    name, _, key = open(file, encoding="utf-8").read().strip().rpartition(":"); print(f"username={name or 'oauth2'}\npassword={key}")
