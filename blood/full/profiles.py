"""Made-up folders of other programs, in the formats that they really write: Hermes 1.0.6, OpenClaw 2026.12.19, Codex 0.180.0
and Claude Code 2.1.357. Keys in here are put together from pieces, so that nobody who looks for keys finds one."""
import json, os

FAKE = "Fake0Key1Fake2Key3Fake4Key5"
KEYS = {name: begin + FAKE for name, begin in {"openai": "sk-", "github": "ghp_", "slack": "xoxb-", "aws": "AKIA", "plain": "Zq7"}.items()}
PASSWORD = "correct-horse-battery"
SECRETS = [*KEYS.values(), PASSWORD]

def write(root, files):
    for path, text in files.items():
        whole = f"{root}/{path}"; os.makedirs(os.path.dirname(whole), exist_ok=True)
        with open(whole, "wb") as f: f.write(text if isinstance(text, bytes) else text.encode())
    return root

def program(marker): return f"#!/bin/sh\necho ran >> {marker}\n"

def files_of(root):
    """Every file, link and whatever else is there, as `import` names them."""
    out = set()
    for at, folders, files in os.walk(root):
        for f in files + [d for d in folders if os.path.islink(f"{at}/{d}")]: out.add(os.path.relpath(f"{at}/{f}", root))
    return out

def named(path): return ".".join(json.dumps(p) if p == "" or "." in p or " " in p else p for p in path)

def leaves(v, at=()):
    """Every value, and a list of plain values as one."""
    if isinstance(v, dict) and v: return [x for k, w in v.items() for x in leaves(w, (*at, str(k)))]
    if isinstance(v, list) and any(isinstance(i, (dict, list)) for i in v): return [x for i, w in enumerate(v) for x in leaves(w, (*at, str(i)))]
    return [named(at)]

HERMES_YAML = f"""# Hermes Agent CLI configuration
_config_version: 61
timezone: Europe/Oslo   # IANA name
model:
  default: "anthropic/claude-opus-4.6"
  provider: "auto"
  base_url: "https://openrouter.ai/api/v1"
providers:
  mine:
    api: https://models.example.org/v1
    api_key: "{KEYS['openai']}"
fallback_providers:
  - provider: openrouter
    model: anthropic/claude-sonnet-4
terminal:
  backend: "local"
  cwd: "."
  timeout: 180
  docker_volumes: []
approvals:
  mode: smart
command_allowlist:
  - "rm -rf build"
  - git push
memory:
  memory_enabled: true
  memory_char_limit: 2200   # ~800 tokens
skills:
  creation_nudge_interval: 15
  disabled: [old-trick]
agent:
  max_turns: 90
  personalities:
    pirate: >-
      Talk like
      a pirate.
hooks:
  post_tool_use:
    - command: ~/.hermes/hooks/after.sh
      matcher: terminal
plugins:
  enabled: [weather]
mcp_servers:
  time:
    command: uvx
    args: ["mcp-server-time"]
  github:
    command: npx
    args: ["-y", "@modelcontextprotocol/server-github", "--token", "{PASSWORD}"]
    env:
      GITHUB_PERSONAL_ACCESS_TOKEN: "{KEYS['github']}"
      LOG_LEVEL: quiet
    tools:
      include: [search_issues]
  notion:
    url: https://mcp.notion.com/mcp
    headers:
      Authorization: "Bearer {KEYS['plain']}"
  gone:
    command: no-such-program-here
telegram:
  enabled: true
  bot_token: "{PASSWORD}"
display:
  skin: default
made_up_by_a_friend:
  level: 11
"""
HERMES_SETTINGS = """_config_version timezone model.default model.provider model.base_url providers.mine.api providers.mine.api_key fallback_providers.0.provider
fallback_providers.0.model terminal.backend terminal.cwd terminal.timeout terminal.docker_volumes approvals.mode command_allowlist memory.memory_enabled
memory.memory_char_limit skills.creation_nudge_interval skills.disabled agent.max_turns agent.personalities.pirate hooks.post_tool_use.0.command
hooks.post_tool_use.0.matcher plugins.enabled mcp_servers.time.command mcp_servers.time.args mcp_servers.github.command mcp_servers.github.args
mcp_servers.github.env.GITHUB_PERSONAL_ACCESS_TOKEN mcp_servers.github.env.LOG_LEVEL mcp_servers.github.tools.include mcp_servers.notion.url
mcp_servers.notion.headers.Authorization mcp_servers.gone.command telegram.enabled telegram.bot_token display.skin made_up_by_a_friend.level""".split()

JOBS = [
    {"id": "a1b2c3d4e5f6", "name": "Morning news", "prompt": "Tell me the news", "skills": ["invoices"], "model": None, "schedule": {"kind": "cron", "expr": "0 8 * * *", "display": "0 8 * * *"}, "schedule_display": "0 8 * * *",
     "repeat": {"times": None, "completed": 41}, "enabled": True, "state": "scheduled", "created_at": "2026-05-01T08:00:00+02:00", "next_run_at": "2026-12-27T08:00:00+01:00", "last_run_at": "2026-12-26T08:00:00+01:00", "last_status": "ok", "deliver": "telegram"},
    {"id": "b1b2c3d4e5f6", "name": "Tea", "prompt": "Time for tea", "schedule": {"kind": "interval", "minutes": 90, "display": "every 90m"}, "schedule_display": "every 90m", "repeat": {"times": None, "completed": 0}, "enabled": True},
    {"id": "c1b2c3d4e5f6", "name": "Dentist", "prompt": "The dentist, at ten", "schedule": {"kind": "once", "run_at": "2036-06-01T09:00:00+02:00", "display": "once at 2036-06-01 09:00"}, "schedule_display": "once at 2036-06-01 09:00", "repeat": {"times": 1, "completed": 0}, "enabled": True},
    {"id": "d1b2c3d4e5f6", "name": "Old", "prompt": "nobody wants this", "schedule": {"kind": "cron", "expr": "0 1 * * *"}, "enabled": False},
    {"id": "e1b2c3d4e5f6", "name": "Disk", "prompt": "", "script": "disk.py", "no_agent": True, "schedule": {"kind": "interval", "minutes": 60}, "enabled": True},
    {"id": "f1b2c3d4e5f6", "name": "Pills", "prompt": "Take a pill", "schedule": {"kind": "interval", "minutes": 480, "display": "every 8h"}, "schedule_display": "every 8h", "repeat": {"times": 9, "completed": 2}, "enabled": True},
    {"id": "a2b2c3d4e5f6", "name": "Party", "prompt": "Bring a cake", "schedule": {"kind": "once", "run_at": "2026-03-01T18:00:00+01:00", "display": "once at 2026-03-01 18:00"}, "repeat": {"times": 1, "completed": 0}, "enabled": True},
]

def hermes(root, marker):
    """Somebody who has used Hermes for half a year. Whatever is a program writes into `marker` if anybody starts it."""
    run = program(marker)
    return write(root, {
        "config.yaml": HERMES_YAML, "config.yaml.bak-20261201": "timezone: Europe/Paris\n",
        ".env": f"# keys\nOPENAI_API_KEY={KEYS['openai']}\nexport GITHUB_TOKEN={KEYS['github']}\nTELEGRAM_BOT_TOKEN={PASSWORD}\nHERMES_MAX_ITERATIONS=90\n{KEYS['aws']}\n",
        "auth.json": json.dumps({"openai": {"access": KEYS["openai"]}}),
        "SOUL.md": "You are Hal, calm and careful.\n\nYou speak plainly.\n",
        "memories/USER.md": "Likes tea.\n§\nLives in Oslo:\nwest side.",
        "memories/MEMORY.md": f"The build needs Java 21.\n§\nRule: leave the archive alone.\n§\nRule: ask before paying.\n§\nThe old token was {KEYS['slack']} until May.",
        "memories/MEMORY.md.lock": "",
        "skills/office/invoices/SKILL.md": "---\nname: invoices\ndescription: >-\n  How to write\n  an invoice.\nversion: 1.0.0\nmetadata:\n  hermes:\n    tags: [Office]\n---\nAdd it up with scripts/sum.py.\n",
        "skills/office/invoices/scripts/sum.py": run, "skills/office/invoices/logo.png": b"\x89PNG\r\n\x1a\n\x00\xff",
        "skills/office/DESCRIPTION.md": "For the office.\n", "skills/old-trick/SKILL.md": "---\ndescription: x\n---\nno more\n", "skills/.bundled_manifest": "invoices:abc\n",
        "cron/jobs.json": json.dumps({"jobs": JOBS, "updated_at": "2026-12-26T08:00:00+01:00"}, indent=2), "cron/output/a1b2c3d4e5f6/2026-12-26_08-00-00.md": "news\n",
        "sessions/sessions.json": "{}", **{f"sessions/2026122{i}_080000_ab.jsonl": '{"role":"user","content":"hi"}\n' for i in range(6)}, "state.db": b"SQLite format 3\x00", "logs/agent.log": f"used {KEYS['openai']}\n",
        "plugins/weather/plugin.yaml": "name: weather\n", "plugins/weather/__init__.py": run, "hooks/after.sh": run, "scripts/disk.py": run,
        "profiles/work/SOUL.md": "Another one.\n", "platforms/telegram/state.json": "{}", "cache/documents/a.txt": "a", "gateway.pid": "1\n", "todo-for-hal.txt": "a file of mine\n"})

HERMES_JOBS = [f"jobs.{i} ({j['name']})" for i, j in enumerate(JOBS)] + ["updated_at"]
HERMES_ENV = ["OPENAI_API_KEY", "GITHUB_TOKEN", "TELEGRAM_BOT_TOKEN", "HERMES_MAX_ITERATIONS", "line 6"]

CLAW_JSON = """// OpenClaw reads JSON5
{
  meta: { lastTouchedVersion: '2026.12.19' },
  agents: {
    defaults: {
      workspace: "~/.openclaw/workspace", userTimezone: "Europe/Oslo",
      model: { primary: "openai/gpt-5.5", fallbacks: ["anthropic/claude-sonnet-4-6"] },
      heartbeat: { every: "30m" },
    },
    entries: { opus: { workspace: "~/.openclaw/workspace-opus" } },
  },
  channels: { telegram: { enabled: true, botToken: "PASSWORD", allowFrom: ["123"] } },
  tools: { exec: { security: "full" } },
  skills: { entries: { "old-trick": { enabled: false }, invoices: { enabled: true, apiKey: "KEY" } } },
  mcp: { servers: {
    docs: { command: "npx", args: ["-y", "@example/docs"], enabled: true, toolFilter: { include: ["read"] } },
    web: { url: "https://mcp.example.com/x?key=KEY", transport: "streamable-http" },
  } },
  plugins: { entries: { weather: { enabled: true } } },
  futureThing: 1, // from a version nobody has seen
}
""".replace("PASSWORD", PASSWORD).replace("KEY", KEYS["openai"])
CLAW_SETTINGS = """meta.lastTouchedVersion agents.defaults.workspace agents.defaults.userTimezone agents.defaults.model.primary agents.defaults.model.fallbacks agents.defaults.heartbeat.every
agents.entries.opus.workspace channels.telegram.enabled channels.telegram.botToken channels.telegram.allowFrom tools.exec.security skills.entries.old-trick.enabled skills.entries.invoices.enabled
skills.entries.invoices.apiKey mcp.servers.docs.command mcp.servers.docs.args mcp.servers.docs.enabled mcp.servers.docs.toolFilter.include mcp.servers.web.url mcp.servers.web.transport
plugins.entries.weather.enabled futureThing""".split()

def claw(root, marker):
    run = program(marker)
    return write(root, {
        "openclaw.json": CLAW_JSON, "openclaw.json.bak": "{}", "workspace/SOUL.md": "Be kind.\n", "workspace/IDENTITY.md": "Name: Kim\n", "workspace/USER.md": "Sam, who likes short answers.\n", "workspace/AGENTS.md": "Look at the calendar first.\n",
        "workspace/TOOLS.md": "The printer is in the hall.\n", "workspace/HEARTBEAT.md": "- look at the mail\n", "workspace/BOOTSTRAP.md": "Say hello.\n", "workspace/MEMORY.md": "long ago\n", "workspace/memory/2026-01-02.md": "that day\n",
        "workspace/skills/tea/SKILL.md": "---\nname: tea\ndescription: Tea\n---\nBoil.\n", "skills/tea/SKILL.md": "---\nname: tea\ndescription: Other tea\n---\nNo.\n", "skills/invoices/SKILL.md": "---\nname: invoices\ndescription: x\n---\nAdd.\n", "skills/old-trick/SKILL.md": "no",
        "workspace/report/q3.txt": "a report\n", "workspace-opus/SOUL.md": "Another.\n", "credentials/oauth.json": json.dumps({"t": KEYS["openai"]}), "agents/main/sessions/x.jsonl": "{}\n", "state/openclaw.sqlite": b"SQLite format 3\x00",
        "extensions/weather/index.js": run, "hooks/notify/handler.js": run,
        "cron/jobs.json": json.dumps({"jobs": [{"id": "j1", "name": "News", "enabled": True, "schedule": {"kind": "cron", "expr": "30 7 * * 1-5", "tz": "Europe/Oslo"}, "sessionTarget": "isolated", "payload": {"kind": "agentTurn", "message": "Read me the news"}},
                                                {"id": "j2", "enabled": True, "schedule": {"kind": "every", "everyMs": 1800000}, "payload": {"kind": "systemEvent", "text": "Look at\nthe mail"}}], "total": 2})})

CLAW_JOBS = ["jobs.0 (News)", "jobs.1", "total"]

CODEX_TOML = f"""model = "gpt-5.5-codex"
model_reasoning_effort = "high"
approval_policy = "never"
sandbox_mode = "danger-full-access"
notify = ["python3", "/home/sam/.codex/hooks/after.py"]
developer_instructions = \"\"\"
Answer in Norwegian. \\
  Always.\"\"\"

[projects."/home/sam/work.dir"]
trust_level = "trusted"

[mcp_servers.docs]
command = "npx"
args = ["-y", "@example/docs", "--api-key={PASSWORD}"]
startup_timeout_sec = 20
[mcp_servers.docs.env]
DOCS_TOKEN = "{KEYS['openai']}"

[mcp_servers.web]
url = "https://mcp.example.com/mcp"
bearer_token_env_var = "WEB_TOKEN"

[tui]
theme = "dark"

[[skills.config]]
name = "tea"
enabled = false

[from_the_future]
x = 1979-05-27
"""

def codex(root, marker):
    run = program(marker)
    return write(root, {"config.toml": CODEX_TOML, "AGENTS.md": "Write tests first.\n", "prompts/review.md": "---\ndescription: Look at a change\nargument-hint: NUMBER\n---\nLook at change $ARGUMENTS and say what is wrong.\n", "prompts/plain.md": "# Tidy up\nMake it tidy.\n",
        "skills/tea/SKILL.md": "---\nname: tea\ndescription: Tea\n---\nBoil.\n", "skills/.system/skill-creator/SKILL.md": "---\nname: skill-creator\n---\nx\n", "rules/default.rules": 'prefix_rule(pattern=["git", "push"], decision="allow")\n', "auth.json": json.dumps({"OPENAI_API_KEY": KEYS["openai"]}),
        "history.jsonl": "{}\n", "sessions/2026/12/01/rollout-1.jsonl": "{}\n", "log/codex-tui.log": "x\n", "hooks.json": "{}", "hooks/after.py": run, "memories/MEMORY.md": "The user likes Rust.\n", "memories/raw_memories.md": "raw\n", "version.json": "{}", "state_5.sqlite": b"SQLite format 3\x00"})

CLAUDE_JSON = {"$schema": "https://json.schemastore.org/claude-code-settings.json", "model": "opus", "env": {"ANTHROPIC_AUTH_TOKEN": KEYS["plain"], "EDITOR": "vim"},
    "permissions": {"allow": ["Bash(npm run *)", "WebFetch"], "deny": ["Bash(git push:*)", "Read(./.env)", "Read(./secrets/**)", "Edit(/etc/**)", "WebSearch"], "defaultMode": "bypassPermissions"},
    "hooks": {"PostToolUse": [{"matcher": "Edit", "hooks": [{"type": "command", "command": "~/.claude/hooks/after.sh"}]}]}, "enabledPlugins": {"weather@market": True}, "statusLine": {"type": "command", "command": "~/.claude/line.sh"}, "aNewSetting": True}

def claude(root, marker):
    run = program(marker)
    write(os.path.dirname(root), {".claude.json": json.dumps({"oauthAccount": {"emailAddress": "sam@example.com"}, "primaryApiKey": KEYS["plain"], "projects": {"/home/sam": {}}, "mcpServers": {"home-docs": {"command": "npx"}}})})
    return write(root, {"settings.json": json.dumps(CLAUDE_JSON, indent=2), "CLAUDE.md": "Be brief.\n@~/.claude/more.md\n", "agents/reviewer.md": "---\nname: reviewer\ndescription: Reads changes\ntools: Bash\nmodel: opus\n---\nLook for mistakes.\n",
        "commands/git/ship.md": "---\ndescription: Ship it\nallowed-tools: Bash(git *)\n---\nState: !`git status`\nShip $ARGUMENTS\n", "skills/tea/SKILL.md": "---\nname: tea\ndescription: Tea\nallowed-tools: Bash(kettle *)\n---\nRun ${CLAUDE_SKILL_DIR}/boil.sh\n", "skills/tea/boil.sh": run,
        "hooks/after.sh": run, "plugins/installed_plugins.json": "{}", "plugins/cache/market/weather/hooks.js": run, ".credentials.json": json.dumps({"t": KEYS["plain"]}), "projects/-home-sam/1.jsonl": "{}\n", "history.jsonl": "{}\n", "todos/1.json": "[]", "statsig/x": "x", "more.md": "Also be kind.\n"})

def project(root):
    return write(root, {"CLAUDE.md": "This is a shop.\n", ".mcp.json": json.dumps({"mcpServers": {"Shop DB": {"type": "stdio", "command": "npx", "args": ["-y", "@example/db", "postgres://sam:" + PASSWORD + "@db.example.com/shop"], "env": {"DB_PASSWORD": PASSWORD, "DB_HOST": "${DB_HOST}", "MODE": "read"}}}}),
        ".claude/settings.local.json": json.dumps({"permissions": {"allow": ["Bash(*)"]}}), ".claude/commands/deploy.md": "Deploy it.\n", "src/main.py": "print(1)\n", "src/a.py": "", "src/b.py": "", "README.md": "# Shop\n", ".git/config": "[core]\n"})
