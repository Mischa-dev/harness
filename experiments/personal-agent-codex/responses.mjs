// The CLI always speaks streaming Responses. Our forwarding proxy gets one
// ordinary (non-streaming) Responses call at a time, never the CLI's native
// instructions, working directory, headers, tools, account or session metadata.
// Validate the complete output *before* emitting any executable item to Codex.
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { isDeepStrictEqual } from 'node:util'

async function readJSON(stream, maxBytes) {
  const chunks = []
  let size = 0
  for await (const bytes of stream) {
    if ((size += bytes.byteLength) > maxBytes) throw Error('Context limit reached')
    chunks.push(bytes)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const incomplete = () => Error('Model turn incomplete')
const validCount = (n) => Number.isSafeInteger(n) && n >= 0

function account(store, day, lane, usage, cost) {
  const input = usage?.input_tokens,
    output = usage?.output_tokens
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0
  if (![input, output, cached].every(validCount) || cached > input) throw incomplete()
  const total = usage.total_tokens ?? input + output
  if (!validCount(total) || total < input + output) throw incomplete()
  const usd = cost
    ? ((input - cached) * cost.input +
        cached * (cost.cacheRead ?? cost.input) +
        output * cost.output) /
      1_000_000
    : 0
  if (!Number.isFinite(usd)) throw incomplete()
  store.run(
    'UPDATE usage SET tokens=tokens+?,cost=cost+? WHERE d=? AND lane=?',
    total,
    usd,
    day,
    lane,
  )
}

function message(item) {
  if (item.role !== 'assistant' || !Array.isArray(item.content)) throw incomplete()
  const content = item.content.map((p) => {
    if (p.type !== 'output_text' || typeof p.text !== 'string') throw incomplete()
    return { type: 'output_text', text: p.text, annotations: [] }
  })
  return { type: 'message', role: 'assistant', status: 'completed', content }
}

// Only reconstruct the user request supplied by Harness and the Codex-managed
// history of this one turn. Drop developer prompts, local skills and OS context.
function requestBody(raw, opts, calls) {
  const { engine, instructions, question, images, catalog } = opts
  if (raw.model !== engine.model.id || !raw.stream || !Array.isArray(raw.input)) throw incomplete()
  const tools = []
  for (const [name, t] of catalog) {
    if (!raw.tools?.some((entry) => entry.type === 'function' && entry.name === name))
      throw incomplete()
    tools.push({
      type: 'function',
      name,
      description: t.description,
      parameters: t.parameters,
      strict: false,
    })
  }
  const user = { type: 'message', role: 'user', content: [{ type: 'input_text', text: question }] }
  const input = [user]
  const outputs = new Set()
  for (const item of raw.input) {
    if (item.type === 'function_call') {
      const expected = calls.get(item.call_id)
      if (
        !expected?.handled ||
        item.name !== expected.name ||
        !isDeepStrictEqual(JSON.parse(item.arguments), expected.args)
      )
        throw incomplete()
      input.push({
        type: item.type,
        name: item.name,
        arguments: item.arguments,
        call_id: item.call_id,
      })
    } else if (item.type === 'function_call_output') {
      if (
        !calls.get(item.call_id)?.handled ||
        typeof item.output !== 'string' ||
        outputs.has(item.call_id)
      )
        throw incomplete()
      outputs.add(item.call_id)
      input.push({ type: item.type, call_id: item.call_id, output: item.output })
    } else if (item.type === 'reasoning' && item.encrypted_content) {
      input.push({ type: 'reasoning', summary: [], encrypted_content: item.encrypted_content })
    } else if (item.type === 'message' && item.role === 'assistant') {
      input.push(message(item))
    }
  }
  if (outputs.size !== calls.size) throw incomplete()
  const body = {
    model: engine.model.id,
    instructions,
    input,
    tools,
    parallel_tool_calls: false,
    store: false,
    stream: false,
    max_output_tokens: engine.model.maxTokens,
    include: ['reasoning.encrypted_content'],
  }
  if (JSON.stringify(body).length > 125000) throw Error('Context limit reached')
  for (const image of images) {
    if (!/^image\/(?:jpeg|png|webp)$/.test(image.mimeType)) throw Error('Invalid image')
    user.content.push({
      type: 'input_image',
      image_url: 'data:' + image.mimeType + ';base64,' + image.data,
    })
  }
  return body
}

function checkedItems(result, catalog, calls) {
  if (result.status !== 'completed' || !Array.isArray(result.output)) throw incomplete()
  const items = result.output.map((item, i) => {
    const id = item.id ?? 'item_' + i
    if (typeof id !== 'string' || (item.status && item.status !== 'completed')) throw incomplete()
    if (item.type === 'message') return { id, ...message(item) }
    if (item.type === 'reasoning') {
      if (typeof item.encrypted_content !== 'string') throw incomplete()
      return { type: 'reasoning', id, summary: [], encrypted_content: item.encrypted_content }
    }
    // Native commands, custom tools and namespaced tools never reach the CLI.
    if (
      item.type !== 'function_call' ||
      item.namespace != null ||
      !catalog.has(item.name) ||
      typeof item.call_id !== 'string' ||
      !item.call_id ||
      calls.has(item.call_id) ||
      typeof item.arguments !== 'string'
    )
      throw incomplete()
    if (calls.size >= 16) throw Error('Turn limit reached')
    const args = JSON.parse(item.arguments)
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw incomplete()
    calls.set(item.call_id, { name: item.name, args, handled: false })
    return {
      type: 'function_call',
      id,
      status: 'completed',
      name: item.name,
      call_id: item.call_id,
      arguments: item.arguments,
    }
  })
  if (!items.some((it) => it.type === 'function_call' || it.type === 'message')) throw incomplete()
  return items
}

export async function openResponses(opts, fail) {
  const { engine, catalog, store, background, config, signal } = opts
  const lane = background ? 'background' : 'chat'
  const path = '/' + randomBytes(24).toString('hex') + '/v1'
  const calls = new Map()
  let rounds = 0,
    busy = false,
    complete = false

  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== path + '/responses') {
      res.writeHead(404).end()
      return
    }
    try {
      signal.throwIfAborted()
      if (busy || complete) throw incomplete()
      busy = true
      if (++rounds > (background ? 6 : 10)) throw Error('Turn limit reached')
      const body = requestBody(await readJSON(req, 1_000_000), opts, calls)
      signal.throwIfAborted()
      if (store.exhausted(config, lane)) throw Error('Daily call budget reached')
      const day = store.reserve(
        lane,
        background ? (config.backgroundCalls ?? 8) : (config.chatCalls ?? 80),
      )
      const response = await fetch(engine.url, {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: 'Bearer local-proxy' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw incomplete()
      }
      const result = await readJSON(response.body, 2_000_000)
      account(store, day, lane, result.usage, engine.model.cost)
      const items = checkedItems(result, catalog, calls)
      complete = !items.some((item) => item.type === 'function_call')
      const id = 'resp_' + rounds
      const event = (type, fields) =>
        'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n'
      const frames = [
        event('response.created', { response: { id, status: 'in_progress' } }),
        ...items.map((item, output_index) =>
          event('response.output_item.done', { item, output_index }),
        ),
        event('response.completed', {
          response: { id, status: 'completed', output: items, usage: result.usage },
        }),
      ]
      signal.throwIfAborted()
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(frames.join(''))
    } catch (e) {
      res.writeHead(400).end()
      fail(/^(Daily call|Model calls|Context limit|Turn limit)/.test(e.message) ? e : incomplete())
    } finally {
      busy = false
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port + path,
    take({ callId, namespace, tool, arguments: args }) {
      const entry = calls.get(callId)
      if (
        namespace != null ||
        !entry ||
        entry.handled ||
        entry.name !== tool ||
        !isDeepStrictEqual(entry.args, args)
      )
        throw incomplete()
      entry.handled = true
      return catalog.get(tool)
    },
    get complete() {
      return complete
    },
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
