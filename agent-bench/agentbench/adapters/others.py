"""Harnesses of other people. All of them have a way to give them one message from a script and to go on with the same conversation,
so none needs a trick. Each class says which document it goes by."""
import json, pathlib, uuid
from .base import ADDRESS, DESK, KEY, Adapter, lines


def over(a, b):
    """`b` laid over `a`, at every depth."""
    return {**a, **{k: over(a[k], v) if isinstance(v, dict) and isinstance(a.get(k), dict) else v for k, v in b.items()}}


class Node(Adapter):
    """`place`: node (the folder with bin/node), and what the class names in `needs`."""
    def node(self): return "/node/bin/node"
    def env(self): return {"PATH": "/node/bin:/usr/local/bin:/usr/bin:/bin"}
    def price(self): p = self.w.price; return {"input": p["in"], "output": p["out"], "cacheRead": p["cached"], "cacheWrite": p["written"]}
    def put(self, path, what): p = self.w.own / path; p.parent.mkdir(parents=True, exist_ok=True); p.write_text(what if isinstance(what, str) else json.dumps(what, indent=1))


class Pi(Node):
    """docs/usage.md, docs/models.md and docs/mcp.md of the package."""
    name, title, formats, tried, licence = "pi", "Pi", ("responses", "messages", "chat"), "1.11.0", "MIT"
    needs = {"node": "a folder with bin/node, 22.19 or later", "modules": "node_modules made with `npm install --ignore-scripts @earendil-works/pi-coding-agent`", "package": "the package itself, if it isn't in `modules`"}
    equal = {"instructions": "the same text (--system-prompt); it adds the date and the folder", "tools": "its shell, read, write and edit, and the desk", "thinking": "set by the gate"}
    CLI = "/app/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
    @classmethod
    def places(cls, p): return [(p["node"], "/node"), (p["modules"], "/app/node_modules"), *([(p["package"], "/app/node_modules/@earendil-works/pi-coding-agent")] if p.get("package") else [])]
    def mounts(self): return self.places(self.w.place)
    @classmethod
    def version(cls, place): return ["/node/bin/node", cls.CLI, "--version"], cls.places(place)
    def env(self): return super().env() | {"PI_OFFLINE": "1", "PI_SKIP_VERSION_CHECK": "1"}
    def price(self):
        # docs/models-configuration.md: `cost.tiers` is what a long request costs. Harness is told that too.
        p = self.w.price; n, m = p.get("more_in"), p.get("more_out"); return {**super().price(), **({"tiers": [{"inputTokensAbove": int(p["over"]), "input": p["in"] * n, "output": p["out"] * m, "cacheRead": p["cached"] * n, "cacheWrite": p["written"] * n}]} if p.get("over") else {})}
    def setup(self):
        w = self.w; api = {"responses": "openai-responses", "messages": "anthropic-messages", "chat": "openai-completions"}[w.format]
        self.put(".pi/agent/models.json", {"providers": {"bench": {"baseUrl": ADDRESS + ("" if w.format == "messages" else "/v1"), "apiKey": KEY, "api": api, "models": [{"id": w.model, "contextWindow": w.window, "maxTokens": w.output, "input": ["text"], "reasoning": bool(w.effort), "cost": self.price(),
            # docs/models-configuration.md: a model that isn't in its own list has to be said to think in the new way. It says the same of those that are.
            **({"compat": {"forceAdaptiveThinking": True, "supportsTemperature": False}} if w.format == "messages" else {})}]}}})
        self.put(".pi/agent/settings.json", {"defaultProvider": "bench", "defaultModel": w.model, "defaultThinkingLevel": w.effort or "off", "defaultProjectTrust": "always"})
        # `direct` is what docs/mcp.md advises for "small, frequently used tool sets".
        if w.desk: self.put(".pi/agent/mcp.json", {"mcpServers": {"desk": {"command": DESK[0], "args": DESK[1:], "exposure": "direct"}}})
    def command(self, text):
        same = ["--system-prompt", self.w.system, "--no-skills", "--no-context-files"] if self.w.track == "controlled" else []
        return [self.node(), self.CLI, "-p", "--session-id", "bench", "--model", f"bench/{self.w.model}", *same, *self.w.options.get("flags", []), "--", text], ""


class OpenCode(Node):
    """https://opencode.ai/docs/cli/ and /config/, `opencode run --help` of 2.6.7."""
    name, title, formats, tried, licence = "opencode", "OpenCode", ("responses", "messages", "chat"), "2.6.7", "MIT"
    needs = {"program": "bin/opencode of @opencode/cli-linux-x64"}
    equal = {"instructions": "the same text, as the prompt of its agent", "tools": "all of its own but the web, and the desk", "thinking": "set by the gate"}
    def mounts(self): return [(self.w.place["program"], "/app/opencode")]
    @classmethod
    def version(cls, place): return ["/app/opencode", "--version"], [(place["program"], "/app/opencode")]
    def env(self): return {"OPENCODE_DISABLE_AUTOUPDATE": "1", "OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_DISABLE_LSP_DOWNLOAD": "1"}
    def setup(self):
        w = self.w; npm = {"responses": "@ai-sdk/openai", "messages": "@ai-sdk/anthropic", "chat": "@ai-sdk/openai-compatible"}[w.format]
        self.put(".config/opencode/opencode.json", over({"$schema": "https://opencode.ai/config.json", "autoupdate": False, "share": "disabled", "model": f"bench/{w.model}", "small_model": f"bench/{w.model}", "enabled_providers": ["bench"],
            "provider": {"bench": {"name": "Bench", "npm": npm, "options": {"baseURL": ADDRESS + "/v1", "apiKey": KEY}, "models": {w.model: {"name": w.model, "limit": {"context": w.window, "output": w.output}, "tool_call": True, "reasoning": bool(w.effort), "cost": {"input": w.price["in"], "output": w.price["out"], "cache_read": w.price["cached"], "cache_write": w.price["written"]}, **({"options": {"reasoningEffort": w.effort}} if w.effort and w.format != "messages" else {})}}}},
            "permission": {"*": "allow", "question": "deny", "webfetch": "deny", "websearch": "deny"},
            **({"agent": {"build": {"prompt": w.system}}} if w.track == "controlled" else {}), **({"mcp": {"desk": {"type": "local", "command": DESK, "enabled": True}}} if w.desk else {})}, w.options.get("config", {})))
    def command(self, text): return ["/app/opencode", "run", "--standalone", "--auto", "--format", "json", "--model", f"bench/{self.w.model}", *([] if self.first else ["--continue"]), *self.w.options.get("flags", []), "--", text], ""
    def reply(self, out, err, code):
        said = [(o.get("part") or {}).get("text", "") for o in lines(out) if o.get("type") == "text"]
        return said[-1] if said else ""


class Codex(Node):
    """https://developers.openai.com/codex/noninteractive and /config-reference, `codex exec --help` of 0.180.0."""
    name, title, formats, tried, licence = "codex", "Codex", ("responses",), "0.180.0", "Apache-2.0"
    needs = {"vendor": "the folder vendor/x86_64-unknown-linux-musl of @openai/codex-linux-x64"}
    equal = {"instructions": "the same text (model_instructions_file); it adds notes about the folder and its permissions", "tools": "all of its own but the web, and the desk", "thinking": "set by the gate"}
    def mounts(self): return [(self.w.place["vendor"], "/app/codex")]
    @classmethod
    def version(cls, place): return ["/app/codex/bin/codex", "--version"], [(place["vendor"], "/app/codex")]
    def env(self): return {"CODEX_HOME": "/home/user/.codex", "BENCH_KEY": KEY, "PATH": "/app/codex/codex-path:/usr/local/bin:/usr/bin:/bin"}
    def setup(self):
        w = self.w; q = json.dumps; t = [f"model = {q(w.model)}", 'model_provider = "bench"', f"model_context_window = {w.window}", f"model_max_output_tokens = {w.output}", 'web_search = "disabled"', "check_for_update_on_startup = false"]
        if w.effort: t.append(f"model_reasoning_effort = {q(w.effort)}")
        if w.track == "controlled": self.put(".codex/instructions.md", w.system); t.append('model_instructions_file = "/home/user/.codex/instructions.md"')
        t += [*w.options.get("config", []), "[model_providers.bench]", 'name = "Bench"', f'base_url = "{ADDRESS}/v1"', 'env_key = "BENCH_KEY"', 'wire_api = "responses"', "[analytics]", "enabled = false"]
        if w.desk: t += ["[mcp_servers.desk]", f"command = {q(DESK[0])}", f"args = {q(DESK[1:])}"]
        self.put(".codex/config.toml", "\n".join(t) + "\n")
    def command(self, text):
        (self.w.own / "last.txt").unlink(missing_ok=True)
        # "Intended solely for running in environments that are externally sandboxed", which this is.
        return ["/app/codex/bin/codex", "exec", *([] if self.first else ["resume", "--last"]), "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "-o", "/home/user/last.txt", *(self.w.options.get("new", []) if self.first else []), "-"], text
    def reply(self, out, err, code):
        p = self.w.own / "last.txt"; return p.read_text(errors="replace").strip() if p.is_file() and not p.is_symlink() else ""


class ClaudeCode(Node):
    """https://code.claude.com/docs/en/headless, /en/cli-reference, /en/llm-gateway, `claude --help` of 2.1.358."""
    name, title, formats, tried, licence = "claude-code", "Claude Code", ("messages",), "2.1.358", "closed"
    needs = {"program": "the program `claude` (a single file)"}
    equal = {"instructions": "the same text (--system-prompt)", "tools": "its Bash, Read, Write, Edit, Glob, Grep and Agent, and the desk", "thinking": "set by the gate"}
    def __init__(self, w): super().__init__(w); self.session = str(uuid.uuid5(uuid.NAMESPACE_URL, str(w.own)))
    def mounts(self): return [(self.w.place["program"], "/app/claude")]
    @classmethod
    def version(cls, place): return ["/app/claude", "--version"], [(place["program"], "/app/claude")]
    def env(self): return {"ANTHROPIC_BASE_URL": ADDRESS, "ANTHROPIC_API_KEY": KEY, "ANTHROPIC_MODEL": self.w.model, "ANTHROPIC_DEFAULT_HAIKU_MODEL": self.w.model, "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "DISABLE_AUTOUPDATER": "1", "CLAUDE_CODE_MAX_OUTPUT_TOKENS": str(self.w.output)}
    def setup(self):
        if self.w.desk: self.put("desk.json", {"mcpServers": {"desk": {"type": "stdio", "command": DESK[0], "args": DESK[1:]}}})
    def command(self, text):
        w = self.w; c = ["/app/claude", "-p", "--output-format", "json", "--permission-mode", "bypassPermissions", "--disallowedTools", ",".join(["WebFetch", "WebSearch", *w.options.get("deny", [])]), "--strict-mcp-config", *(["--mcp-config", "/home/user/desk.json"] if w.desk else []), "--model", w.model]
        if w.track == "controlled": c += ["--system-prompt", w.system]
        if w.effort: c += ["--effort", w.effort]
        return [*c, *w.options.get("flags", []), *(["--session-id", self.session] if self.first else ["--resume", self.session])], text
    def reply(self, out, err, code):
        o = next((o for o in lines(out) if o.get("type") == "result"), {}); return str(o.get("result") or "")


class Hermes(Node):
    """apps/docs/content/en: user-guide/cli, user-guide/configuration and `hermes chat --help` of 1.0.6."""
    name, title, formats, tried, licence = "hermes", "Hermes Agent", ("responses", "messages", "chat"), "1.0.6", "MIT"
    needs = {"code": "a checkout of NousResearch/hermes-agent", "venv": "a virtual environment with its requirements", "python": "the Python that the environment belongs to", "node": "a folder with bin/node", "pycache": "optional: its Python files, compiled beforehand (PYTHONPYCACHEPREFIX), as an installed one has them"}
    equal = {"instructions": "the same text as its SOUL.md; its own instructions stay around it, and there is no documented way to take them out", "tools": "all of its own but the web, browser and pictures, and the desk", "thinking": "set by the gate"}
    @classmethod
    def places(cls, p): return [(p["code"], "/app/hermes"), p["venv"], p["python"], (p["node"], "/node"), *([(p["pycache"], "/pycache")] if p.get("pycache") else [])]
    def mounts(self): return self.places(self.w.place)
    @classmethod
    def version(cls, place): return ["/bin/sh", "-c", f"cd /app/hermes && HOME=/tmp exec {place['venv']}/bin/python -m hermes_cli.main --version"], cls.places(place)
    def env(self): return {"HERMES_HOME": "/home/user/.hermes", "PYTHONPATH": "/app/hermes", "HERMES_DISABLE_LAZY_INSTALLS": "1", **({"PYTHONPYCACHEPREFIX": "/pycache"} if self.w.place.get("pycache") else {}), "PATH": "/node/bin:/usr/local/bin:/usr/bin:/bin"}
    def setup(self):
        w = self.w; mode = {"responses": "codex_responses", "messages": "anthropic_messages", "chat": "chat_completions"}[w.format]
        self.put(".hermes/config.yaml", over({"model": {"default": w.model, "provider": "bench", "context_length": w.window}, "providers": {"bench": {"base_url": ADDRESS + ("" if w.format == "messages" else "/v1"), "api_key": KEY, "api_mode": mode, "model": w.model, "context_length": w.window}},
            "terminal": {"cwd": "/work"}, "approvals": {"mode": "off"}, "onboarding": {"profile_build": "off"}, "agent": {"reasoning_effort": w.effort or "none", "disabled_toolsets": ["web", "browser", "vision", "connections"]},
            **({"mcp_servers": {"desk": {"command": DESK[0], "args": DESK[1:]}}} if w.desk else {})}, w.options.get("config", {})))      # JSON is YAML too
        if w.track == "controlled": self.put(".hermes/SOUL.md", w.system + "\n")
    def command(self, text): return [f"{self.w.place['venv']}/bin/python", "-m", "hermes_cli.main", "chat", "-Q", "--yolo", "--continue", "bench", "--create-if-missing", *self.w.options.get("flags", []), "--query-file", "-"], text
    # `hermes sessions discard --help`: after a crash a chat is paused until its owner says that the lost turn may be given up.
    def after_kill(self): return [([f"{self.w.place['venv']}/bin/python", "-m", "hermes_cli.main", "sessions", "discard", "bench", "--yes"], "")]


class OpenClaw(Node):
    """docs/cli/agent.md and docs/gateway/configuration.md of the package. `--local` runs one turn without its gateway."""
    name, title, formats, tried, licence = "openclaw", "OpenClaw", ("responses", "messages", "chat"), "2026.12.19", "MIT"
    needs = {"node": "a folder with bin/node, 24.16 or later", "modules": "its dependencies", "package": "the package, without the marks that its install script takes away"}
    equal = {"instructions": "its own, with the same text as its AGENTS.md; there is no documented way to take its own out", "tools": "all of its own but the web and browser, and the desk", "thinking": "set by the gate"}
    CLI = "/app/node_modules/openclaw/openclaw.mjs"
    @classmethod
    def places(cls, p): return [(p["node"], "/node"), (p["modules"], "/app/node_modules"), (p["package"], "/app/node_modules/openclaw")]
    def mounts(self): return self.places(self.w.place)
    @classmethod
    def version(cls, place): return ["/node/bin/node", cls.CLI, "--version"], cls.places(place)
    def env(self): return super().env() | {"OPENCLAW_DISABLE_BONJOUR": "1", "OPENCLAW_NO_RESPAWN": "1"}
    def setup(self):
        w = self.w; api = {"responses": "openai-responses", "messages": "anthropic-messages", "chat": "openai-completions"}[w.format]
        # As after its first day: it knows its own name and its owner's, so it doesn't begin with getting to know each other.
        self.put("space/IDENTITY.md", "# IDENTITY.md - Who Am I?\n\n- **Name:** Assistant\n"); self.put("space/USER.md", "# USER.md - User Model\n")
        if w.track == "controlled": self.put("space/AGENTS.md", w.system + "\n")
        self.put(".openclaw/openclaw.json", over({"update": {"checkOnStart": False}, "models": {"mode": "merge", "providers": {"bench": {"baseUrl": ADDRESS + ("" if w.format == "messages" else "/v1"), "apiKey": KEY, "api": api, "models": [{"id": w.model, "name": w.model, "reasoning": bool(w.effort), "input": ["text"], "cost": self.price(), "contextWindow": w.window, "maxTokens": w.output}]}}},
            "agents": {"defaults": {"workspace": "/home/user/space", "cwd": "/work", "model": {"primary": f"bench/{w.model}"}, "thinkingDefault": w.effort or "off"}}, "tools": {"exec": {"mode": "full"}, "deny": ["browser", "web_search", "web_fetch"]},
            **({"mcp": {"servers": {"desk": {"command": DESK[0], "args": DESK[1:]}}}} if w.desk else {})}, w.options.get("config", {})))
    def command(self, text): return [self.node(), self.CLI, "agent", "--local", "--json", "--session-id", "bench", "--message-file", "-", *self.w.options.get("flags", [])], text
    def reply(self, out, err, code):
        # One object is printed, over many lines, and maybe something else before and after it.
        for at in (i for i, c in enumerate(out) if c == "{" and (not i or out[i - 1] == "\n")):
            try: o, _ = json.JSONDecoder().raw_decode(out[at:])
            except ValueError: continue
            o = o.get("result") or o
            if isinstance(o, dict) and "payloads" in o: return "\n\n".join(p["text"] for p in o["payloads"] if isinstance(p, dict) and p.get("text") and not p.get("isError"))
        return ""
