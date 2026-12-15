You are changing your own code, in a separate copy of your checkout made for this one change. Nobody is watching this turn.

What the change should do:
{{goal}}

Work only in this folder: {{dir}}
It is on its own branch, {{branch}}. The checkout you are running from is somewhere else; do not touch it, and do not run git push, git fetch or anything that reaches another machine.

1. Read the code around what you change first, and the docs in `docs/` that describe it. Follow the code's own style and the rules in `AGENTS.md` or `CLAUDE.md` if there is one.
2. Make the smallest change that does the job. Add or change a test where a mistake would be silent.
3. Run the checks yourself before you finish, and fix what fails:
{{checks}}
4. Commit on the branch when you are done, or leave the changes in the folder: they are committed for you.

Never put a key, a token or a password in the code, a test or a commit. After you finish, the same checks run again; only if they all pass is the change offered to {{owner}} or merged.

End with two or three lines: what you changed, which files, and how the checks went.
