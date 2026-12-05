import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadSuite, render, SuiteError } from '../src/suite.js'

async function suiteFrom(yaml: string, prompt = 'Classify: {{message}}') {
  const dir = await mkdtemp(join(tmpdir(), 'etalon-'))
  await writeFile(join(dir, 'prompt.md'), prompt)
  await writeFile(join(dir, 'prompt.v2.md'), `v2 ${prompt}`)
  await writeFile(join(dir, 'etalon.yaml'), yaml)
  return join(dir, 'etalon.yaml')
}

const BASE = `
prompt: prompt.md
targets:
  - { id: small, baseUrl: "http://x/v1/", model: m }
cases:
  - id: one
    vars: { message: hi }
    expect: [{ contains: hello }]
`

describe('loadSuite', () => {
  it('reads a suite and resolves the prompt next to it', async () => {
    const s = await loadSuite(await suiteFrom(BASE))
    expect(s.prompt).toBe('Classify: {{message}}')
    expect(s.targets[0]).toEqual({
      id: 'small',
      baseUrl: 'http://x/v1',
      model: 'm',
      temperature: 0,
    })
    expect(s.repeat).toBe(1)
    expect(s.threshold).toBe(1)
  })

  it('swaps the prompt without touching the cases', async () => {
    const s = await loadSuite(await suiteFrom(BASE), { prompt: 'prompt.v2.md' })
    expect(s.prompt.startsWith('v2 ')).toBe(true)
    expect(s.cases).toHaveLength(1)
  })

  it.each([
    ['an unknown check', BASE.replace('contains: hello', 'smells: good'), 'unknown check "smells"'],
    [
      'a check with two keys',
      BASE.replace('{ contains: hello }', '{ contains: a, equals: b }'),
      'exactly one key',
    ],
    [
      'a broken regex',
      BASE.replace('{ contains: hello }', '{ matches: "(" }'),
      'not a valid regular expression',
    ],
    ['a case with no checks', BASE.replace('[{ contains: hello }]', '[]'), 'measures nothing'],
    [
      'a duplicate case',
      `${BASE}  - { id: one, expect: [{ equals: x }] }\n`,
      'duplicate case "one"',
    ],
    ['a repeat of zero', `${BASE}repeat: 0\n`, 'an integer from 1 to 20'],
  ])('refuses %s', async (_, yaml, message) => {
    await expect(loadSuite(await suiteFrom(yaml))).rejects.toThrow(message)
  })
})

describe('render', () => {
  it('fills placeholders and refuses a missing one', () => {
    expect(render('Hi {{ name }}, {{name}}', { name: 'Ana' }, 'x')).toBe('Hi Ana, Ana')
    expect(() => render('{{who}}', {}, 'case a')).toThrow(SuiteError)
    expect(() => render('{{who}}', {}, 'case a')).toThrow('case a: no value for {{who}}')
  })
})
