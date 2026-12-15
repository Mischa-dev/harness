// Reading a JSON schema for the settings form, and editing a settings file by path.
// Pure functions with no browser API: test/web.test.ts checks them under Node.
//
// The settings file holds only what differs from the defaults, so the two operations that
// matter are change() (write a value, or remove it when it is the default again) and
// unset() (remove a value and any group left empty by that).

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * What sort of control a schema needs:
 * boolean, number, string, choice (one of a few fixed values), list (of strings), tuple,
 * nullable (a value or nothing), object (named fields), record (entries by name), or json
 * (anything else: edited as raw JSON).
 */
export function kindOf(schema) {
  if (!isObject(schema)) return 'json'
  if (Array.isArray(schema.anyOf)) {
    if (schema.anyOf.every((s) => isObject(s) && 'const' in s)) return 'choice'
    if (schema.anyOf.length === 2 && schema.anyOf.some((s) => s?.type === 'null')) return 'nullable'
    return 'json'
  }
  if (Array.isArray(schema.enum) || 'const' in schema) return 'choice'
  if (schema.type === 'boolean') return 'boolean'
  if (schema.type === 'integer' || schema.type === 'number') return 'number'
  if (schema.type === 'string') return 'string'
  if (schema.type === 'array') {
    if (Array.isArray(schema.items)) return schema.items.every((s) => ['string', 'number', 'boolean'].includes(kindOf(s))) ? 'tuple' : 'json'
    return kindOf(schema.items) === 'string' ? 'list' : 'json'
  }
  if (schema.type === 'object') {
    if (isObject(schema.properties)) return 'object'
    const item = recordItem(schema)
    if (item && kindOf(item) !== 'json') return 'record'
    // A record of "anything" is edited whole, unless each entry is itself a group of anything (parts' settings).
    if (item && item.type === 'object') return 'record'
  }
  return 'json'
}

export const choices = (schema) => schema.enum ?? (schema.anyOf ? schema.anyOf.map((s) => s.const) : [schema.const])
export const recordItem = (schema) => (isObject(schema.patternProperties) ? Object.values(schema.patternProperties)[0] : isObject(schema.additionalProperties) ? schema.additionalProperties : undefined)
export const innerOfNullable = (schema) => schema.anyOf.find((s) => s?.type !== 'null')
/** True when an object schema takes keys beyond the ones it names. */
export const isOpen = (schema) => schema.additionalProperties === true || (isObject(schema.properties) && isObject(schema.patternProperties))

export const get = (object, path) => path.reduce((o, key) => (isObject(o) || Array.isArray(o) ? o[key] : undefined), object)

export function set(object, path, value) {
  let o = object
  for (const key of path.slice(0, -1)) {
    if (!isObject(o[key])) o[key] = {}
    o = o[key]
  }
  o[path.at(-1)] = value
}

/** Remove a value, then every group above it that is left empty. */
export function unset(object, path) {
  const trail = []
  let o = object
  for (const key of path.slice(0, -1)) {
    if (!isObject(o[key])) return
    trail.push([o, key])
    o = o[key]
  }
  delete o[path.at(-1)]
  for (const [parent, key] of trail.reverse()) {
    if (Object.keys(parent[key]).length) break
    delete parent[key]
  }
}

/** The same layering the server does: objects merge key by key, anything else is replaced whole. */
export function merge(base, over) {
  if (over === undefined) return base
  if (!isObject(over) || !isObject(base)) return over
  const out = { ...base }
  for (const [key, value] of Object.entries(over)) out[key] = merge(out[key], value)
  return out
}

export function equal(a, b) {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]))
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((key) => key in b && equal(a[key], b[key]))
  }
  return false
}

/** Write a value into the file. One that equals the default (or is emptied) is removed instead, so the file stays short. */
export function change(file, defaults, path, value) {
  if (value === undefined || equal(value, get(defaults, path))) unset(file, path)
  else set(file, path, value)
}

/** A starting value for a new entry in a record. A group starts empty: the check then says what it still needs. */
export function blank(schema) {
  const kind = kindOf(schema)
  if (kind === 'boolean') return false
  if (kind === 'number') return schema.minimum ?? 0
  if (kind === 'string') return ''
  if (kind === 'choice') return choices(schema)[0]
  if (kind === 'list') return []
  if (kind === 'tuple') return schema.items.map(blank)
  if (kind === 'nullable') return null
  return {}
}

/**
 * Problems as the server words them ("limits.dailyCost: must be >= 0") by the setting they
 * are about. A file name in front ("config.json: ") is dropped. Lines about no setting in
 * particular come back under "".
 */
export function problemsByPath(problems) {
  const out = new Map()
  for (const line of problems ?? []) {
    const text = String(line).replace(/^[\w.-]+\.json: /, '')
    const m = /^([^\s:]+): ([\s\S]*)$/.exec(text)
    const where = m && m[1] !== '(top' ? m[1] : ''
    const message = m && where ? m[2] : text.replace(/^\(top level\): /, '')
    if (!out.has(where)) out.set(where, [])
    out.get(where).push(message)
  }
  return out
}

/** The problems at a setting, or anywhere beneath it. */
export function problemsUnder(byPath, path) {
  const here = path.join('.')
  const found = []
  for (const [where, messages] of byPath) if (where && (where === here || where.startsWith(`${here}.`))) found.push(...messages.map((message) => ({ where, message })))
  return found
}

/** Everything a schema says about what it holds, as one run of text: the names and descriptions below it. */
function wordsBelow(schema, depth = 0) {
  if (!isObject(schema) || depth > 3) return ''
  const below = [...Object.entries(isObject(schema.properties) ? schema.properties : {}).map(([key, sub]) => `${key} ${wordsBelow(sub, depth + 1)}`), wordsBelow(recordItem(schema), depth + 1)]
  return `${schema.description ?? ''} ${below.join(' ')}`.trim()
}

/**
 * Every setting a schema describes, for search: [{ path, description, more }]. Record entries
 * come from `value`. A record with no entries yet (no channels, no hooks) still has `more`:
 * what an entry of it may hold, so a search for "telegram" finds "channels".
 */
export function flatten(schema, value, path = []) {
  const kind = kindOf(schema)
  const here = [{ path, description: schema?.description ?? '', more: kind === 'record' ? wordsBelow(recordItem(schema)) : '' }]
  if (kind === 'object') {
    for (const [key, sub] of Object.entries(schema.properties)) if (key !== '$schema') here.push(...flatten(sub, value?.[key], [...path, key]))
  } else if (kind === 'record') {
    for (const key of Object.keys(isObject(value) ? value : {})) here.push(...flatten(recordItem(schema), value[key], [...path, key]))
  }
  return here
}

/** True when every word of the query is in the setting's name or description. */
export function matches(query, path, description = '') {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const text = `${path.join('.')} ${path.join(' ')} ${description}`.toLowerCase()
  return words.every((word) => text.includes(word))
}

/** "unaskedTurnsPerDay" reads as "Unasked turns per day". Names people chose themselves (entries) are left alone. */
export const humanise = (key) => {
  const words = String(key).replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
  return words === key && /[^a-z]/.test(key) ? key : words.charAt(0).toUpperCase() + words.slice(1).toLowerCase()
}

/**
 * What each option of a choice does, when the schema says so: { option: 'one line' }. A part
 * writes it as a description on each option (Type.Literal('short', { description: '...' })).
 */
export function choiceNotes(schema) {
  const out = {}
  for (const option of Array.isArray(schema?.anyOf) ? schema.anyOf : []) if (isObject(option) && 'const' in option && typeof (option.description ?? option.title) === 'string') out[String(option.const)] = option.description ?? option.title
  return out
}

/** How a value reads in one short line ("on", "8", "none", "3 items"). */
export function brief(value) {
  if (value === undefined) return 'not set'
  if (value === null) return 'none'
  if (value === true) return 'on'
  if (value === false) return 'off'
  if (value === '') return 'empty'
  if (Array.isArray(value)) return value.length ? (value.every((v) => typeof v === 'string' || typeof v === 'number') && value.join(', ').length <= 60 ? value.join(', ') : `${value.length} items`) : 'empty list'
  if (isObject(value)) return `${Object.keys(value).length} entries`
  return String(value)
}
