import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parse } from 'yaml'
import type { Check } from './checks.js'

export interface Target {
  id: string
  baseUrl: string
  model: string
  apiKeyEnv?: string
  temperature: number
  maxTokens?: number
}

export interface Case {
  id: string
  vars: Record<string, string>
  expect: Check[]
}

export interface Suite {
  /** absolute path of the suite file, so relative paths inside it resolve */
  file: string
  promptFile: string
  prompt: string
  system?: string
  targets: Target[]
  repeat: number
  /** share of repeats that must pass for a case to pass */
  threshold: number
  cases: Case[]
}

export class SuiteError extends Error {}

const fail = (where: string, what: string): never => {
  throw new SuiteError(`${where}: ${what}`)
}

const str = (v: unknown, where: string): string =>
  typeof v === 'string' && v.length > 0 ? v : fail(where, 'expected a non-empty string')

const CHECKS = new Set([
  'equals',
  'contains',
  'notContains',
  'matches',
  'json',
  'maxChars',
  'oneOf',
])

function check(raw: unknown, where: string): Check {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return fail(where, 'a check is an object with one key')
  const keys = Object.keys(raw)
  if (keys.length !== 1)
    return fail(where, `a check has exactly one key, got ${keys.join(', ') || 'none'}`)
  const kind = keys[0] as string
  if (!CHECKS.has(kind)) return fail(where, `unknown check "${kind}"`)
  const value = (raw as Record<string, unknown>)[kind]
  if (kind === 'maxChars' && (typeof value !== 'number' || value <= 0))
    fail(where, 'maxChars takes a positive number')
  if (kind === 'matches') {
    try {
      new RegExp(str(value, `${where}.matches`))
    } catch {
      fail(where, `"${String(value)}" is not a valid regular expression`)
    }
  }
  if (kind === 'oneOf' && !(Array.isArray(value) && value.every((v) => typeof v === 'string'))) {
    fail(where, 'oneOf takes a list of strings')
  }
  return { [kind]: value } as Check
}

export async function loadSuite(path: string, opts: { prompt?: string } = {}): Promise<Suite> {
  const file = resolve(path)
  const doc = parse(await readFile(file, 'utf8')) as Record<string, unknown> | null
  if (!doc || typeof doc !== 'object') fail(path, 'empty suite')
  const d = doc as Record<string, unknown>
  const here = dirname(file)

  // --prompt swaps the template without touching the suite: that is how two
  // versions of a prompt get measured against the same cases.
  const promptFile = resolve(here, opts.prompt ?? str(d.prompt, 'prompt'))
  const prompt = await readFile(promptFile, 'utf8')

  const targets = Array.isArray(d.targets) ? d.targets : fail('targets', 'expected a list')
  if (targets.length === 0) fail('targets', 'at least one target')
  const seen = new Set<string>()
  const parsedTargets = targets.map((t: Record<string, unknown>, i: number): Target => {
    const where = `targets[${i}]`
    const id = str(t.id, `${where}.id`)
    if (seen.has(id)) fail(where, `duplicate target "${id}"`)
    seen.add(id)
    const target: Target = {
      id,
      baseUrl: str(t.baseUrl, `${where}.baseUrl`).replace(/\/+$/, ''),
      model: str(t.model, `${where}.model`),
      temperature: typeof t.temperature === 'number' ? t.temperature : 0,
    }
    if (t.apiKeyEnv !== undefined) target.apiKeyEnv = str(t.apiKeyEnv, `${where}.apiKeyEnv`)
    if (typeof t.maxTokens === 'number') target.maxTokens = t.maxTokens
    return target
  })

  const cases = Array.isArray(d.cases) ? d.cases : fail('cases', 'expected a list')
  const ids = new Set<string>()
  const parsedCases = cases.map((c: Record<string, unknown>, i: number): Case => {
    const where = `cases[${i}]`
    const id = str(c.id, `${where}.id`)
    if (ids.has(id)) fail(where, `duplicate case "${id}"`)
    ids.add(id)
    const vars: Record<string, string> = {}
    for (const [k, v] of Object.entries((c.vars as Record<string, unknown>) ?? {}))
      vars[k] = String(v)
    const expect = Array.isArray(c.expect)
      ? c.expect
      : fail(`${where}.expect`, 'expected a list of checks')
    if (expect.length === 0) fail(`${where}.expect`, 'a case without checks measures nothing')
    return {
      id,
      vars,
      expect: expect.map((e: unknown, j: number) => check(e, `${where}.expect[${j}]`)),
    }
  })

  const repeat = typeof d.repeat === 'number' ? d.repeat : 1
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20)
    fail('repeat', 'an integer from 1 to 20')
  const threshold = typeof d.threshold === 'number' ? d.threshold : 1
  if (threshold <= 0 || threshold > 1) fail('threshold', 'a share between 0 and 1')

  const suite: Suite = {
    file,
    promptFile,
    prompt,
    targets: parsedTargets,
    repeat,
    threshold,
    cases: parsedCases,
  }
  if (d.system !== undefined) suite.system = str(d.system, 'system')
  return suite
}

/** {{name}} placeholders. A missing variable is an error, not an empty string. */
export function render(template: string, vars: Record<string, string>, where: string): string {
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, name: string) => {
    const v = vars[name]
    if (v === undefined) throw new SuiteError(`${where}: no value for {{${name}}}`)
    return v
  })
}
