---
name: groceries
description: Keep the list of groceries, and put it in the order of the shop.
metadata:
  {
    "openclaw":
      {
        "emoji": "🧺",
        "os": ["linux", "darwin"],
        "requires": { "bins": ["sort"], "env": ["SHOP_TOKEN"], "config": ["browser.enabled"] },
        "primaryEnv": "SHOP_TOKEN",
      },
  }
---

The list is `groceries.md`, one thing per line. Sort it by the shelves in `shelves.md` before you show it.
