import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { diffRuns } from '../src/diff.js'
import { diffMarkdown } from '../src/report.js'
import { runSuite } from '../src/run.js'
import type { Suite } from '../src/suite.js'
import { Recorder, ReplayMiss } from '../src/target.js'

// A vendor that answers from a script, and counts what it was asked.
function vendor(answer: (prompt: string, n: number) => string | number) {
  let calls = 0
  const fetcher = (async (_url: string, init: RequestInit) => {
    calls++
    const body = JSON.parse(String(init.body)) as { messages: { content: string }[] }
    const prompt = body.messages.at(-1)?.content ?? ''
    const a = answer(prompt, calls)
    if (typeof a === 'number') return new Response('busy', { status: a })
    return Response.json({
      choices: [{ message: { content: a } }],
      usage: { prompt_tokens: 10, completion_tokens: 3 },
    })
  }) as typeof fetch
  return { fetcher, calls: () => calls }
}

const suite = (prompt: string, repeat = 1, threshold = 1): Suite => ({
  file: join(process.cwd(), 'etalon.yaml'),
  promptFile: join(process.cwd(), 'p.md'),
  prompt,
  repeat,
  threshold,
  targets: [{ id: 'small', baseUrl: 'http://vendor/v1', model: 'm', temperature: 0 }],
  cases: [
    {
      id: 'double-charge',
      vars: { m: 'I was charged twice' },
      expect: [{ json: { category: 'billing' } }],
    },
    {
      id: 'lost-parcel',
      vars: { m: 'My parcel never came' },
      expect: [{ json: { category: 'shipping' } }],
    },
  ],
})

const triage = (p: string) =>
  p.includes('charged') ? '{"category":"billing"}' : '{"category":"shipping"}'
const tmp = () => mkdtemp(join(tmpdir(), 'etalon-rec-'))

describe('runSuite', () => {
  it('scores every case and records what the model said', async () => {
    const v = vendor(triage)
    const run = await runSuite(suite('Triage: {{m}}'), new Recorder(await tmp(), 'live', v.fetcher))
    expect(run.summary).toEqual({ cases: 2, passed: 2, failed: 0 })
    expect(run.results[0]?.attempts[0]?.cached).toBe(false)
    expect(v.calls()).toBe(2)
  })

  it('replays from the recordings without calling anyone', async () => {
    const dir = await tmp()
    await runSuite(suite('Triage: {{m}}'), new Recorder(dir, 'live', vendor(triage).fetcher))
    const silent = vendor(() => {
      throw new Error('should not be called')
    })
    const run = await runSuite(suite('Triage: {{m}}'), new Recorder(dir, 'replay', silent.fetcher))
    expect(run.summary.passed).toBe(2)
    expect(run.results.every((r) => r.attempts.every((a) => a.cached))).toBe(true)
    expect(silent.calls()).toBe(0)
  })

  it('refuses to replay a prompt it has never seen', async () => {
    const dir = await tmp()
    await runSuite(suite('Triage: {{m}}'), new Recorder(dir, 'live', vendor(triage).fetcher))
    await expect(
      runSuite(suite('Classify: {{m}}'), new Recorder(dir, 'replay', vendor(triage).fetcher)),
    ).rejects.toThrow(ReplayMiss)
  })

  it('keeps repeats apart and passes on a share of them', async () => {
    // the second answer of every three is wrong
    const v = vendor((p, n) => (n % 3 === 2 ? '{"category":"other"}' : triage(p)))
    const run = await runSuite(
      suite('Triage: {{m}}', 3, 0.67),
      new Recorder(await tmp(), 'live', v.fetcher),
      { concurrency: 1 },
    )
    expect(v.calls()).toBe(6)
    expect(run.results.map((r) => r.passRate)).toEqual([2 / 3, 2 / 3])
    expect(run.summary.passed).toBe(2)
  })

  it('retries a busy vendor before giving up', async () => {
    const v = vendor((p, n) => (n === 1 ? 429 : triage(p)))
    const run = await runSuite(
      suite('Triage: {{m}}'),
      new Recorder(await tmp(), 'live', v.fetcher),
      { concurrency: 1 },
    )
    expect(run.summary.passed).toBe(2)
    expect(v.calls()).toBe(3)
  })
})

describe('diffRuns', () => {
  it('catches the case a new prompt broke, and says why', async () => {
    const dir = await tmp()
    const base = await runSuite(
      suite('Triage: {{m}}'),
      new Recorder(dir, 'live', vendor(triage).fetcher),
    )
    // the new prompt's answers lose the shipping category
    const head = await runSuite(
      suite('Triage, briefly: {{m}}'),
      new Recorder(
        dir,
        'live',
        vendor((p) =>
          p.includes('charged') ? '{"category":"billing"}' : '{"category":"delivery"}',
        ).fetcher,
      ),
    )
    const d = diffRuns(base, head)
    expect(d.regressed).toBe(1)
    expect(d.rows[0]).toMatchObject({
      case: 'lost-parcel',
      change: 'regressed',
      before: 1,
      after: 0,
      why: 'json: category: "delivery"',
    })
    const md = diffMarkdown(d)
    expect(md.startsWith('**Blocked.** 1 case got worse.')).toBe(true)
    expect(md).toContain('| lost-parcel | small | regressed | 100% | 0% |')
    expect(diffMarkdown(d, 1).startsWith('**Allowed.**')).toBe(true)
  })
})
