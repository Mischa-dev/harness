import { systemClock } from './clock.mjs'
// Optional personal Google MCP server. Each profile runs a separate process.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { pathToFileURL } from 'node:url'

export function google(env, request = fetch, clock = systemClock) {
  const server = new McpServer({ name: 'mail-calendar', version: '1.0.0' })
  let token = env.ACCESS_TOKEN,
    expires = token ? Infinity : 0
  async function api(path, body) {
    if (clock.now() > expires) {
      if (!env.REFRESH_TOKEN || !env.CLIENT_ID || !env.CLIENT_SECRET)
        throw Error('Google connection required')
      const res = await request('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: env.REFRESH_TOKEN,
          client_secret: env.CLIENT_SECRET,
          client_id: env.CLIENT_ID,
        }),
        signal: clock.timeout(10000),
      })
      if (!res.ok) throw Error('Reconnect Google account')
      const data = await res.json()
      token = data.access_token
      expires = clock.now() + (data.expires_in - 60) * 1000
    }
    const res = await request('https://www.googleapis.com/' + path, {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: clock.timeout(15000),
    })
    if (!res.ok) throw Error('Google returned ' + res.status)
    return res.json()
  }
  function add(name, description, inputSchema, run) {
    server.registerTool(name, { description, inputSchema }, async (args) => ({
      content: [{ type: 'text', text: JSON.stringify(await run(args)).slice(0, 12000) }],
    }))
  }
  const mail = 'gmail/v1/users/me/',
    events = 'calendar/v3/calendars/primary/events'
  add(
    'email_search',
    'Search Gmail using Gmail search syntax. Read relevant ids using email_read.',
    { query: z.string() },
    (a) => api(mail + 'messages?maxResults=15&q=' + encodeURIComponent(a.query)),
  )
  add(
    'email_read',
    'Get Gmail message text, sender and subject',
    { id: z.string().regex(/^[a-zA-Z0-9_-]+$/) },
    async (a) => {
      const m = await api(mail + 'messages/' + a.id + '?format=full')
      const parts = []
      function collect(p) {
        if (p.mimeType === 'text/plain' && p.body?.data)
          parts.push(Buffer.from(p.body.data, 'base64url').toString())
        for (const child of p.parts ?? []) collect(child)
      }
      collect(m.payload)
      return {
        id: m.id,
        threadId: m.threadId,
        headers: m.payload.headers.filter((h) =>
          ['date', 'from', 'to', 'subject', 'message-id'].includes(h.name.toLowerCase()),
        ),
        text: parts.join('\n') || m.snippet,
      }
    },
  )
  const compose = {
    to: z.string().email(),
    subject: z
      .string()
      .max(180)
      .regex(/^[^\r\n]*$/),
    text: z.string().max(6000),
  }
  function message(a) {
    const subject = Buffer.from(a.subject).toString('base64')
    return {
      raw: Buffer.from(
        [
          'To: ' + a.to,
          'Subject: =?utf-8?B?' + subject + '?=',
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset=utf-8',
          '',
          '' + a.text,
        ].join('\r\n'),
      ).toString('base64url'),
    }
  }
  add('email_draft', 'Create an unsent Gmail draft for owner review', compose, (a) =>
    api(mail + 'drafts', { message: message(a) }),
  )
  add('email_send', 'Send an exact plain text email after approval', compose, (a) =>
    api(mail + 'messages/send', message(a)),
  )
  const dates = {
    start: z.string().datetime({ offset: true }),
    end: z.string().datetime({ offset: true }),
  }
  function validate(a) {
    if (Date.parse(a.start) >= Date.parse(a.end)) throw Error('Invalid interval')
  }
  add(
    'calendar_list',
    'Find upcoming Google Calendar events in a time range. Continue with pageToken until nextPageToken is absent.',
    { ...dates, pageToken: z.string().optional() },
    async (a) => {
      validate(a)
      const result = await api(
        events +
          '?' +
          new URLSearchParams({
            ...(a.pageToken ? { pageToken: a.pageToken } : {}),
            singleEvents: 'true',
            orderBy: 'startTime',
            maxResults: '30',
            timeMin: a.start,
            timeMax: a.end,
          }),
      )
      return {
        nextPageToken: result.nextPageToken,
        items: result.items.map(({ summary, start, end, location, htmlLink }) => ({
          summary,
          start,
          end,
          location,
          htmlLink,
        })),
      }
    },
  )
  add(
    'calendar_create',
    'Create an event on the primary calendar without inviting other people',
    { ...dates, title: z.string(), description: z.string().optional() },
    (a) => {
      validate(a)
      return api(events, {
        summary: a.title,
        description: a.description,
        start: { dateTime: a.start },
        end: { dateTime: a.end },
      })
    },
  )
  return server
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  await google(process.env).connect(new StdioServerTransport())
