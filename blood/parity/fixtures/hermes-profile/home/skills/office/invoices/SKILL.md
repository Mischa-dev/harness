---
name: invoices
description: Make an invoice from the hours of a month, and check its sum.
version: 1.2.0
author: Example Studio
license: MIT
platforms: [linux, macos]
required_environment_variables:
  - name: LEDGER_TOKEN
    prompt: The token of the ledger
    help: https://ledger.example.com/tokens
    required_for: sending the invoice to the ledger
metadata:
  hermes:
    tags: [office, money]
    related_skills: [reminders]
    requires_tools: [terminal]
    config:
      - key: invoices.currency
        description: The currency on each invoice
        default: EUR
---

# Invoices

1. Read the hours of the month from `hours/YYYY-MM.csv`.
2. Run `python3 ${HERMES_SKILL_DIR}/scripts/total.py hours/YYYY-MM.csv`.
3. Write `invoices/YYYY-NNN.md` with the next free number.
4. Compare its sum with what the script said. If they differ, stop and say so.
