// The assistant's one connection to Agent Workspace's tool server, for code that is not the
// model: the Workspace chat (src/parts/workspace-chat.ts), and any part that reports to
// Workspace (a host report, an opportunity). Every part calls workspaceClient() instead of
// making its own, so there is one session, one token and one place to change them.
//
// Where it connects: settings.workspace.url + /api/v1/mcp. The token is the agent account's
// bearer token, read from the environment variable settings.workspace.tokenEnv
// (AGENT_WORKSPACE_TOKEN by default), never from the settings file.
//
// The protocol itself is the vendored runner SDK (src/vendor/aw-runner), which is Workspace's
// own reference client.

import type { Config } from '../config.ts'
import { settingsOf } from '../registry.ts'
import { McpClient } from '../vendor/aw-runner/index.ts'

export type WorkspaceLink = {
  /** The workspace's origin, such as https://workspace.example.com. */
  origin: string
  mcpUrl: string
  token: string
}

type Settings = { url?: string; tokenEnv?: string }

/** Where and as whom, or null with the reason when the settings or the token are missing. */
export function workspaceLink(config: Config, env: Record<string, string | undefined> = process.env): WorkspaceLink | { missing: string } {
  const settings = settingsOf<Settings>(config, 'workspace')
  const tokenEnv = settings.tokenEnv || 'AGENT_WORKSPACE_TOKEN'
  let origin: string
  try {
    origin = new URL(settings.url ?? '').origin
  } catch {
    return { missing: 'settings.workspace.url is not set' }
  }
  const token = env[tokenEnv]
  if (!token) return { missing: `the key ${tokenEnv} is not set` }
  return { origin, mcpUrl: `${origin}/api/v1/mcp`, token }
}

export type WorkspaceClient = { callTool(name: string, args: Record<string, unknown>): Promise<unknown> }

let shared: { key: string; client: WorkspaceClient } | null = null

/** The shared client, made again when the address or the token changes. Throws when either is missing. */
export function workspaceClient(config: Config, fetchImpl?: typeof fetch): WorkspaceClient {
  const link = workspaceLink(config)
  if ('missing' in link) throw new Error(`Agent Workspace is not connected: ${link.missing}`)
  const key = `${link.mcpUrl}\n${link.token}`
  if (!shared || shared.key !== key) shared = { key, client: new McpClient({ url: link.mcpUrl, token: link.token, fetch: fetchImpl }) }
  return shared.client
}

/** For tests: forget the shared client. */
export function resetWorkspaceClient() {
  shared = null
}
