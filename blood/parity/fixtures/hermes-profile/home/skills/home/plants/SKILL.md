---
name: plants
description: Look after the plants. A skill that is also a routine.
metadata:
  hermes:
    tags: [blueprint]
    blueprint:
      schedule: "0 9 * * 1"
      deliver: telegram
      prompt: "Which plants need water this week?"
---

Look at `plants.csv`. Name those whose last day of water is more than ten days ago.
