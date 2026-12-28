---
description: how to read, change and make Word documents (.docx), spreadsheets (.xlsx, .csv) and read a PDF
---
Use `run` with the program `/skills/documents/office` and these `args`. It keeps everything in a file that you didn't change, and works in your files only.

- Read: `["read", "costs.xlsx"]`, then `"Total"` for one sheet or `"Total!A1:F40"` for a part. Formulas stand behind their values.
- Set cells: `["set", "costs.xlsx", "Total!B2=12", "Total!B9==SUM(B2:B8)", "C2=2026-05-31"]`. Formulas have English names and commas. `"A1:=0123"` keeps something a text, `"A1="` empties it.
- Make: `["make", "new.xlsx", "--text", "Item,Price\nPen,2\n,=SUM(B2:B2)"]`. A formula with a comma in it goes in quotes, as anywhere in CSV. For `.docx`, `--text` takes `#` headings, `-` and `1.` lists, `|` tables and `**bold**`.
- Change a document: `read` numbers its paragraphs. `"replace", "offer.docx", "old words", "new words"`, `"add", "offer.docx", "--after", "4", "--text", "…"`, `"cut", "offer.docx", "5"`.
- `--to other.xlsx` leaves the first file alone. Do that when your owner hasn't said to change it.
- A PDF: `look` at it. It can't be changed here.

After a change it says which formulas came to another number. What it lists under NOT WORKED OUT has no value until your owner opens the file in a spreadsheet program: tell them so, and never give such a number yourself. The same goes for NOT BROUGHT UP TO DATE in a document. `check` works out every formula of a file and tells where it comes to something else.
