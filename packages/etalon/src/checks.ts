export type Check =
  | { equals: string }
  | { contains: string | string[] }
  | { notContains: string | string[] }
  | { matches: string }
  | { json: true | Record<string, unknown> }
  | { maxChars: number }
  | { oneOf: string[] }

export interface Verdict {
  check: string
  pass: boolean
  detail?: string
}

const list = (v: string | string[]) => (Array.isArray(v) ? v : [v])
const norm = (s: string) => s.trim().toLowerCase()

/** Models wrap JSON in prose or a code fence; take the first object that parses. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const candidates = [fenced?.[1], text]
  for (const c of candidates) {
    if (!c) continue
    const start = c.indexOf('{')
    const end = c.lastIndexOf('}')
    if (start < 0 || end <= start) continue
    try {
      return JSON.parse(c.slice(start, end + 1))
    } catch {}
  }
  return undefined
}

// A subset match: every field the case names must be there with that value.
// Strings compare case-insensitively, because "Billing" and "billing" are the
// same answer to a triage prompt.
function subset(want: unknown, got: unknown, path: string): string | null {
  if (typeof want === 'string' && typeof got === 'string')
    return norm(want) === norm(got) ? null : `${path}: "${got}"`
  if (want === null || typeof want !== 'object')
    return Object.is(want, got) ? null : `${path}: ${JSON.stringify(got)}`
  if (Array.isArray(want)) {
    if (!Array.isArray(got)) return `${path}: not a list`
    for (const [i, w] of want.entries()) {
      const miss = subset(w, got[i], `${path}[${i}]`)
      if (miss) return miss
    }
    return null
  }
  if (got === null || typeof got !== 'object') return `${path}: missing`
  for (const [k, w] of Object.entries(want)) {
    const miss = subset(w, (got as Record<string, unknown>)[k], path ? `${path}.${k}` : k)
    if (miss) return miss
  }
  return null
}

export function verify(check: Check, output: string): Verdict {
  if ('equals' in check) {
    const pass = norm(output) === norm(check.equals)
    return {
      check: 'equals',
      pass,
      ...(pass ? {} : { detail: `got "${output.trim().slice(0, 80)}"` }),
    }
  }
  if ('contains' in check) {
    const missing = list(check.contains).filter((s) => !norm(output).includes(norm(s)))
    return {
      check: 'contains',
      pass: missing.length === 0,
      ...(missing.length ? { detail: `missing ${missing.map((m) => `"${m}"`).join(', ')}` } : {}),
    }
  }
  if ('notContains' in check) {
    const found = list(check.notContains).filter((s) => norm(output).includes(norm(s)))
    return {
      check: 'notContains',
      pass: found.length === 0,
      ...(found.length ? { detail: `found ${found.map((m) => `"${m}"`).join(', ')}` } : {}),
    }
  }
  if ('matches' in check) {
    const pass = new RegExp(check.matches, 'm').test(output)
    return {
      check: 'matches',
      pass,
      ...(pass ? {} : { detail: `no match for /${check.matches}/` }),
    }
  }
  if ('maxChars' in check) {
    const n = output.trim().length
    const pass = n <= check.maxChars
    return { check: 'maxChars', pass, ...(pass ? {} : { detail: `${n} characters` }) }
  }
  if ('oneOf' in check) {
    const pass = check.oneOf.some((o) => norm(o) === norm(output))
    return {
      check: 'oneOf',
      pass,
      ...(pass ? {} : { detail: `got "${output.trim().slice(0, 40)}"` }),
    }
  }
  const parsed = extractJson(output)
  if (parsed === undefined)
    return { check: 'json', pass: false, detail: 'no JSON object in the output' }
  if (check.json === true) return { check: 'json', pass: true }
  const miss = subset(check.json, parsed, '')
  return { check: 'json', pass: miss === null, ...(miss ? { detail: miss } : {}) }
}
