import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
const s = new McpServer({ name: 'tools', version: '1' })
s.registerTool('length', { inputSchema: { text: z.string() } }, ({ text }) => ({
  content: [{ type: 'text', text: String(text.length) }],
}))
await s.connect(new StdioServerTransport())
