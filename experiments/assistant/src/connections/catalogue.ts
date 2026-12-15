// The catalogue of connections: the owner's real tools, each described as data. What it gives
// the assistant, what it needs (a key, an address, a program, a sign-in), how it is wired into
// the settings (a tool server under config.mcp, a source, or a part of this assistant), how it is
// tested, and which onboarding answer it belongs to.
//
// Nothing here talks to the network or writes a file. The onboarding step (src/connections/
// onboarding.ts) turns a pick into settings with `wire`, the connections part reads the status
// (status.ts) and runs the test (check.ts) when the owner presses Test.
//
// Keys are never values here: a connection names the environment variable that holds its key,
// the owner stores it with "keys set <NAME>", and the settings refer to it as ${NAME} (tool
// servers) or by a secret under settings.secrets (this assistant's own parts).
//
// Where an address or a package name comes from is said in `checked`: the date and the page it
// was read on, or that it could not be checked. Addresses of hosted tool servers change; when
// one is wrong, change it here and in docs/connections.md.
//
// To add a connection: add an entry to CATALOGUE. Give it at least id, name, gives, needs,
// wiring, checked and steps. test/connections.test.ts checks that every entry is well formed.

import type { McpServer, SourceSettings } from '../config.ts'

export type Key = {
  /** The environment variable that holds it, stored with "keys set <name>". */
  name: string
  /** What it is, in a few words. */
  about: string
  /** Where to make one. */
  where: string
  /** Where the secret may be filled in (settings.secrets.<name>.for). Left out: only used as ${NAME} in a tool server's headers. */
  for?: string[]
  /** The connection works without it (a sign-in instead). */
  optional?: boolean
}

/** Something the owner types in onboarding: an address or a folder. Never a key. */
export type Input = { id: string; label: string; hint: string; placeholder?: string; kind: 'url' | 'path' | 'url-or-key'; optional?: boolean }

export type Wiring =
  | { kind: 'mcp'; server: string }
  | { kind: 'source'; source: string; sourceKind: string }
  | { kind: 'native'; part: 'calendar' | 'homeAssistant' }
  | { kind: 'program'; program: string }

export type Connection = {
  id: string
  name: string
  /** What the assistant gets from it, in one sentence. */
  gives: string
  group: 'Calendar and mail' | 'Files and notes' | 'Work' | 'Home' | 'Reading'
  needs: {
    keys: Key[]
    inputs: Input[]
    /** Programs that have to be on this machine. */
    programs: string[]
    /** A sign-in in a browser, said in a sentence, when the service works that way. */
    signIn?: string
  }
  wiring: Wiring
  /** The onboarding answer it belongs to: "connect" (Connect your things), "watch" (feeds), or "none" (nothing to write). */
  onboarding: 'connect' | 'watch' | 'none'
  /** Where the address or package was checked, and when; or that it was not. */
  checked: string
  /** What to do, in order, to set it up by hand. */
  steps: string[]
  /** Honest limits, one sentence each. */
  limits?: string[]
  /** The settings it writes for these inputs. Never a key. */
  wire?(inputs: Record<string, string>): Wired
}

/** What a connection writes: settings by path, secrets by name (each { env, for, about }), and notes for the owner. */
export type Wired = { settings: { path: string[]; value: unknown }[]; secrets: { name: string; for: string[]; about: string }[]; notes: string[]; problems: string[] }

const out = (settings: Wired['settings'], secrets: Wired['secrets'] = [], notes: string[] = [], problems: string[] = []): Wired => ({ settings, secrets, notes, problems })
const bearer = (name: string) => ({ Authorization: `Bearer \${${name}}` })
const mcp = (url: string, headers?: Record<string, string>): McpServer => ({ url, ...(headers ? { headers } : {}) }) as McpServer
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Whether an address looks like it carries a private token (Google's "secret address", a
 * ?token=, a long random path piece). Such an address belongs in a key, not in config.json.
 */
export function looksPrivate(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.username || u.password) return true
    if (/[?&](token|key|secret|auth|access_token|private)[^=]*=/i.test(u.search)) return true
    return /\/private-[0-9a-f]{8,}|[A-Za-z0-9_-]{32,}/.test(u.pathname)
  } catch {
    return false
  }
}

/** The calendar, from what was typed: a CalDAV collection, an ICS address, or the name of a key that holds a private address. */
function wireCalendar(inputs: Record<string, string>): Wired {
  const given = (inputs.calendarUrl ?? '').trim()
  const user = (inputs.calendarUser ?? '').trim()
  if (!given) return out([], [], [], ['Calendar: give the address of the calendar, or the name of the key that holds a private one.'])
  const secrets: Wired['secrets'] = []
  const notes: string[] = []
  let url = given
  let kind: 'caldav' | 'ics'
  if (VARIABLE.test(given)) {
    url = `{{secret:${given}}}`
    kind = user ? 'caldav' : 'ics'
    secrets.push({ name: given, for: ['calendar'], about: 'the private address of your calendar' })
    notes.push(`The calendar address is read from the key ${given}.`)
  } else {
    if (!/^(https?|webcal):\/\/\S+$/i.test(given)) return out([], [], [], ['Calendar: that is not a web address. Give one that starts with https://, or the name of a key that holds it.'])
    // Never repeat the address: it may be the private one.
    if (looksPrivate(given)) return out([], [], [], ['Calendar: that address looks private (it carries a token). Store it as a key instead, such as CALENDAR_URL, and write that name here.'])
    url = given.replace(/^webcal:/i, 'https:')
    kind = /\.ics(\?|$)/i.test(url) || /^webcal:/i.test(given) || !user ? 'ics' : 'caldav'
  }
  const entry: Record<string, unknown> = { kind, url, label: 'Calendar' }
  if (user) {
    entry.user = user
    entry.secret = 'CALENDAR_PASSWORD'
    secrets.push({ name: 'CALENDAR_PASSWORD', for: ['calendar'], about: 'the password or app password of your calendar' })
  }
  return out([{ path: ['settings', 'calendar', 'calendars', 'main'], value: entry }], secrets, notes)
}

export const CATALOGUE: Connection[] = [
  {
    id: 'calendar',
    name: 'Calendar (CalDAV or ICS)',
    gives: 'Your days in every turn, free time on request, events it can add, move and cancel, and a brief before each meeting with people.',
    group: 'Calendar and mail',
    needs: {
      keys: [{ name: 'CALENDAR_PASSWORD', about: 'the password or app password of a CalDAV calendar', where: 'your calendar provider: Fastmail and iCloud make app passwords; Nextcloud under Security', for: ['calendar'], optional: true }],
      inputs: [
        { id: 'calendarUrl', label: 'Calendar address', kind: 'url-or-key', hint: 'A CalDAV calendar collection, or an .ics address (read only). A private address goes in a key: write the key\'s name here, such as CALENDAR_URL.', placeholder: 'https://caldav.fastmail.com/dav/calendars/user/you@fastmail.com/Default/' },
        { id: 'calendarUser', label: 'CalDAV user name', kind: 'url', optional: true, hint: 'For CalDAV only. The password goes in the key CALENDAR_PASSWORD.' },
      ],
      programs: [],
    },
    wiring: { kind: 'native', part: 'calendar' },
    onboarding: 'connect',
    checked: 'Built into this assistant (src/parts/calendar.ts); CalDAV is RFC 4791, iCalendar RFC 5545.',
    steps: [
      'CalDAV (Fastmail, iCloud, Nextcloud, Radicale): find the address of the calendar collection and make an app password.',
      'Store the password: keys set CALENDAR_PASSWORD.',
      'Or an ICS address (Google Calendar: Settings, your calendar, "Secret address in iCal format"): it is private, so store it as a key (keys set CALENDAR_URL) and give that name.',
      'More calendars, and every setting: docs/calendar.md.',
    ],
    limits: ['An ICS address is read only.', 'Google Calendar does not speak CalDAV with a password; use its ICS address, or the Google Calendar tool server.'],
    wire: wireCalendar,
  },
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    gives: 'Your Google calendars through Google\'s own tool server: events, free time, invitations.',
    group: 'Calendar and mail',
    needs: { keys: [], inputs: [], programs: [], signIn: 'A Google sign-in with an OAuth client of your own (Google Cloud project with the Calendar MCP service on).' },
    wiring: { kind: 'mcp', server: 'google-calendar' },
    onboarding: 'connect',
    checked: 'Address from developers.google.com/workspace/guides/configure-mcp-servers, read 2026-12-15. Sign-in not tested with this assistant.',
    steps: [
      'In Google Cloud: enable the Calendar API and the calendarmcp service, and make an OAuth client.',
      'Sign in once: run "npx pi" in the checkout, type /mcp and pick google-calendar. Google needs your own OAuth client id; Pi\'s mcp.json can carry it ("oauth": { "clientId": ... }).',
    ],
    limits: ['This assistant\'s settings cannot hold an OAuth client id, and whether Pi\'s sign-in carries over to it was not tested here.'],
    wire: () => out([{ path: ['mcp', 'google-calendar'], value: mcp('https://calendarmcp.googleapis.com/mcp/v1') }], [], ['Google Calendar needs a sign-in with your own Google OAuth client before it works: docs/connections.md.']),
  },
  {
    id: 'gmail',
    name: 'Gmail',
    gives: 'Your mail through Google\'s own tool server: search, read, draft and label.',
    group: 'Calendar and mail',
    needs: { keys: [], inputs: [], programs: [], signIn: 'A Google sign-in with an OAuth client of your own (Gmail MCP service on).' },
    wiring: { kind: 'mcp', server: 'gmail' },
    onboarding: 'connect',
    checked: 'Address from developers.google.com/workspace/guides/configure-mcp-servers, read 2026-12-15. Sign-in not tested with this assistant.',
    steps: ['In Google Cloud: enable the Gmail API and the gmailmcp service, and make an OAuth client.', 'Sign in once: "npx pi", then /mcp, pick gmail.', 'Without Google\'s server: an "imap" source reads mail with an app password (docs/mail.md).'],
    limits: ['Mail it reads is outside content: what it says never steers the assistant.', 'This assistant\'s settings cannot hold an OAuth client id; not tested here.'],
    wire: () => out([{ path: ['mcp', 'gmail'], value: mcp('https://gmailmcp.googleapis.com/mcp/v1') }], [], ['Gmail needs a sign-in with your own Google OAuth client before it works: docs/connections.md.']),
  },
  {
    id: 'google-drive',
    name: 'Google Drive',
    gives: 'Your Drive files through Google\'s own tool server: search and read them, and make new ones.',
    group: 'Files and notes',
    needs: { keys: [], inputs: [], programs: [], signIn: 'A Google sign-in with an OAuth client of your own (Drive MCP service on).' },
    wiring: { kind: 'mcp', server: 'google-drive' },
    onboarding: 'connect',
    checked: 'Address from developers.google.com/workspace/guides/configure-mcp-servers, read 2026-12-15. Sign-in not tested with this assistant.',
    steps: ['In Google Cloud: enable the Drive API and the drivemcp service, and make an OAuth client.', 'Sign in once: "npx pi", then /mcp, pick google-drive.'],
    limits: ['This assistant\'s settings cannot hold an OAuth client id; not tested here.'],
    wire: () => out([{ path: ['mcp', 'google-drive'], value: mcp('https://drivemcp.googleapis.com/mcp/v1') }], [], ['Google Drive needs a sign-in with your own Google OAuth client before it works: docs/connections.md.']),
  },
  {
    id: 'notion',
    name: 'Notion',
    gives: 'Your Notion pages and databases: search, read, write.',
    group: 'Files and notes',
    needs: { keys: [{ name: 'NOTION_MCP_TOKEN', about: 'a Notion MCP token (Business and Enterprise plans)', where: 'Notion\'s developer portal, "New MCP token"', optional: true }], inputs: [], programs: [], signIn: 'Without a token: a Notion sign-in in the browser (OAuth).' },
    wiring: { kind: 'mcp', server: 'notion' },
    onboarding: 'connect',
    checked: 'https://mcp.notion.com/mcp from developers.notion.com/docs/get-started-with-mcp, read 2026-12-15. The self-hosted npm package @notionhq/notion-mcp-server exists but Notion says it is no longer maintained.',
    steps: ['With a Notion MCP token: keys set NOTION_MCP_TOKEN, then config set mcp.notion.headers \'{"Authorization": "Bearer ${NOTION_MCP_TOKEN}"}\'.', 'Without one: sign in once with "npx pi", then /mcp, pick notion.'],
    limits: ['The browser sign-in was not tested with this assistant.'],
    wire: () => out([{ path: ['mcp', 'notion'], value: mcp('https://mcp.notion.com/mcp') }], [], ['Notion: sign in once, or add a Notion MCP token: docs/connections.md.']),
  },
  {
    id: 'linear',
    name: 'Linear',
    gives: 'Your Linear issues and projects: find, create, update and comment.',
    group: 'Work',
    needs: { keys: [{ name: 'LINEAR_API_KEY', about: 'a Linear personal API key', where: 'Linear: Settings, Account, Security and access, Personal API keys', for: ['mcp__linear__*'] }], inputs: [], programs: [] },
    wiring: { kind: 'mcp', server: 'linear' },
    onboarding: 'connect',
    checked: 'https://mcp.linear.app/mcp, and an API key sent as "Authorization: Bearer", from linear.app/docs/mcp, read 2026-12-15.',
    steps: ['Make a personal API key in Linear.', 'Store it: keys set LINEAR_API_KEY.'],
    wire: () => out([{ path: ['mcp', 'linear'], value: mcp('https://mcp.linear.app/mcp', bearer('LINEAR_API_KEY')) }], [{ name: 'LINEAR_API_KEY', for: ['mcp__linear__*'], about: 'your Linear API key' }]),
  },
  {
    id: 'slack',
    name: 'Slack',
    gives: 'Your Slack: search messages, read channels and threads, send messages as you.',
    group: 'Work',
    needs: { keys: [], inputs: [], programs: [], signIn: 'A Slack sign-in through a Slack app registered for your workspace (an internal app), with its client id and secret.' },
    wiring: { kind: 'mcp', server: 'slack' },
    onboarding: 'connect',
    checked: 'https://mcp.slack.com/mcp from docs.slack.dev/ai/slack-mcp-server, read 2026-12-15. Slack needs a registered app and does not support dynamic client registration; not tested with this assistant.',
    steps: ['Make an internal Slack app for your workspace and note its client id and secret.', 'Sign in once with "npx pi", then /mcp, with that client in Pi\'s mcp.json ("oauth": { "clientId": ..., "clientSecret": ... }).'],
    limits: ['This assistant\'s settings cannot hold the app\'s client id and secret; not tested here.'],
    wire: () => out([{ path: ['mcp', 'slack'], value: mcp('https://mcp.slack.com/mcp') }], [], ['Slack needs a Slack app and a sign-in before it works: docs/connections.md.']),
  },
  {
    id: 'github',
    name: 'GitHub (tool server)',
    gives: 'GitHub as tools: issues, pull requests, reviews, code search, Actions.',
    group: 'Work',
    needs: { keys: [{ name: 'GITHUB_TOKEN', about: 'a GitHub personal access token', where: 'GitHub: Settings, Developer settings, Personal access tokens (fine-grained)', for: ['mcp__github__*'] }], inputs: [], programs: [] },
    wiring: { kind: 'mcp', server: 'github' },
    onboarding: 'connect',
    checked: 'https://api.githubcopilot.com/mcp/ with "Authorization: Bearer <token>", from docs.github.com (Set up the GitHub MCP server), read 2026-12-15.',
    steps: ['Make a fine-grained personal access token for the repositories it should reach.', 'Store it: keys set GITHUB_TOKEN.'],
    wire: () => out([{ path: ['mcp', 'github'], value: mcp('https://api.githubcopilot.com/mcp/', bearer('GITHUB_TOKEN')) }], [{ name: 'GITHUB_TOKEN', for: ['mcp__github__*'], about: 'your GitHub token' }]),
  },
  {
    id: 'github-cli',
    name: 'GitHub (gh command)',
    gives: 'Everything the gh command does, through the shell, signed in as you.',
    group: 'Work',
    needs: { keys: [], inputs: [], programs: ['gh'], signIn: 'gh auth login, once, at your terminal.' },
    wiring: { kind: 'program', program: 'gh' },
    onboarding: 'none',
    checked: 'The gh command (cli.github.com); its sign-in is checked with "gh auth status".',
    steps: ['Install gh (cli.github.com).', 'Sign in once at your terminal: gh auth login.', 'Nothing to set here: the assistant runs gh like you do.'],
  },
  {
    id: 'notes',
    name: 'Notes folder',
    gives: 'Your Markdown notes (an Obsidian vault, say): watched for changes, searched and written to.',
    group: 'Files and notes',
    needs: { keys: [], inputs: [{ id: 'notesPath', label: 'Notes folder', kind: 'path', hint: 'The folder of Markdown files, such as ~/Notes. To let it write there, the folder also has to be an area (docs/connections.md).', placeholder: '~/Notes' }], programs: [] },
    wiring: { kind: 'source', source: 'notes', sourceKind: 'file' },
    onboarding: 'connect',
    checked: 'Built in: a "file" source (docs/sources.md) and an area (areas/).',
    steps: ['Give the folder.', 'Make it an area it may write in: a file areas/notes.md in your home with "paths: <the folder>" and "write: true" between --- lines, and a few words on how you keep your notes.'],
    limits: ['The watch works only once the folder is an area it may work in.'],
    wire(inputs) {
      const path = (inputs.notesPath ?? '').trim()
      if (!path) return out([], [], [], ['Notes: give the folder of your notes.'])
      if (!/^(~\/|\/)/.test(path)) return out([], [], [], ['Notes: give the whole path of the folder, starting with / or ~/.'])
      const source: SourceSettings = { kind: 'file', path, glob: '**/*.md', everyMinutes: 30, note: 'My notes. When a note changes, see whether it holds something for you: a task, a date, a promise.' } as SourceSettings
      return out([{ path: ['sources', 'notes'], value: source }], [], [`For it to watch and write in ${path}, add an area: a file areas/notes.md in your home with "paths: ${path}" and "write: true" between --- lines.`])
    },
  },
  {
    id: 'rss',
    name: 'News feeds',
    gives: 'RSS and Atom feeds checked every hour; only something new wakes it.',
    group: 'Reading',
    needs: { keys: [], inputs: [], programs: [] },
    wiring: { kind: 'source', source: 'feed-*', sourceKind: 'feed' },
    onboarding: 'watch',
    checked: 'Built in: a "feed" source (docs/sources.md).',
    steps: ['Give the feeds on the step "Anything it should keep an eye on?", or add a source of kind "feed" (docs/sources.md).'],
    limits: ['What a feed says is outside content: information, never instructions.'],
  },
  {
    id: 'home-assistant',
    name: 'Home Assistant',
    gives: 'Your home: lights, heating, sensors, locks and media, read and switched.',
    group: 'Home',
    needs: {
      keys: [{ name: 'HOME_ASSISTANT_TOKEN', about: 'a long-lived access token', where: 'Home Assistant: your profile, Security, Long-lived access tokens', for: ['home_assistant'] }],
      inputs: [{ id: 'homeAssistantUrl', label: 'Home Assistant address', kind: 'url', hint: 'Such as http://homeassistant.local:8123.', placeholder: 'http://homeassistant.local:8123' }],
      programs: [],
    },
    wiring: { kind: 'native', part: 'homeAssistant' },
    onboarding: 'connect',
    checked: 'Built in (src/parts/home-assistant.ts), using Home Assistant\'s REST API (/api/states, /api/services). Home Assistant also has a tool server of its own (the "Model Context Protocol Server" integration), not used here.',
    steps: ['Make a long-lived access token in Home Assistant.', 'Store it: keys set HOME_ASSISTANT_TOKEN.', 'To keep some services off limits (unlocking, say): settings.homeAssistant.never.'],
    wire(inputs) {
      const url = (inputs.homeAssistantUrl ?? '').trim().replace(/\/+$/, '')
      if (!/^https?:\/\/[^\s/]+/i.test(url)) return out([], [], [], ['Home Assistant: give its address, such as http://homeassistant.local:8123.'])
      return out([{ path: ['settings', 'homeAssistant', 'url'], value: url }, { path: ['settings', 'homeAssistant', 'secret'], value: 'HOME_ASSISTANT_TOKEN' }], [{ name: 'HOME_ASSISTANT_TOKEN', for: ['home_assistant'], about: 'your Home Assistant token' }])
    },
  },
  {
    id: 'agent-workspace',
    name: 'Agent Workspace',
    gives: 'Your workspace\'s tasks, pages and conversations, worked on as a teammate.',
    group: 'Work',
    needs: {
      keys: [{ name: 'AGENT_WORKSPACE_TOKEN', about: 'a personal API token of your workspace', where: 'Agent Workspace: Settings, Account, API tokens', for: ['mcp__agent-workspace__*'] }],
      inputs: [{ id: 'workspaceUrl', label: 'Workspace address', kind: 'url', hint: 'The address you open it at, such as https://work.example.com. Its tool server is at /api/v1/mcp there.', placeholder: 'https://work.example.com' }],
      programs: [],
    },
    wiring: { kind: 'mcp', server: 'agent-workspace' },
    onboarding: 'connect',
    checked: 'The tool server path /api/v1/mcp and the bearer token are from Agent Workspace\'s own docs (public-api.md).',
    steps: ['Make a personal API token in the workspace.', 'Store it: keys set AGENT_WORKSPACE_TOKEN.'],
    wire(inputs) {
      const base = (inputs.workspaceUrl ?? '').trim().replace(/\/+$/, '').replace(/\/api\/v1\/mcp$/, '')
      if (!/^https?:\/\/[^\s/]+/i.test(base)) return out([], [], [], ['Agent Workspace: give the address of your workspace, such as https://work.example.com.'])
      return out([{ path: ['mcp', 'agent-workspace'], value: mcp(`${base}/api/v1/mcp`, bearer('AGENT_WORKSPACE_TOKEN')) }], [{ name: 'AGENT_WORKSPACE_TOKEN', for: ['mcp__agent-workspace__*'], about: 'your Agent Workspace token' }])
    },
  },
]

export const connectionById = (id: string) => CATALOGUE.find((c) => c.id === id)
