import { createHash } from 'node:crypto'
import { relative } from 'node:path'
import { type Verdict, verify } from './checks.js'
import { render, type Suite } from './suite.js'
import type { Recorder } from './target.js'

export interface Attempt {
  output: string
  ms: number
  cached: boolean
  verdicts: Verdict[]
  pass: boolean
}

export interface Result {
  case: string
  target: string
  attempts: Attempt[]
  passRate: number
  pass: boolean
}

export interface Run {
  version: 1
  suite: string
  prompt: { file: string; sha256: string }
  startedAt: string
  repeat: number
  threshold: number
  results: Result[]
  summary: { cases: number; passed: number; failed: number }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** A small pool: enough parallelism to be quick, few enough calls to stay under a rate limit. */
async function pool<T>(jobs: (() => Promise<T>)[], size: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length)
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++
      out[i] = await (jobs[i] as () => Promise<T>)()
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, worker))
  return out
}

export async function runSuite(
  suite: Suite,
  recorder: Recorder,
  opts: { concurrency?: number; onResult?: (r: Result) => void; now?: () => Date } = {},
): Promise<Run> {
  const jobs = suite.cases.flatMap((c) =>
    suite.targets.map((target) => async (): Promise<Result> => {
      const prompt = render(suite.prompt, c.vars, `case ${c.id}`)
      const attempts: Attempt[] = []
      for (let attempt = 0; attempt < suite.repeat; attempt++) {
        const done = await recorder.complete({
          target,
          prompt,
          attempt,
          ...(suite.system ? { system: suite.system } : {}),
        })
        const verdicts = c.expect.map((check) => verify(check, done.output))
        attempts.push({
          output: done.output,
          ms: done.ms,
          cached: done.cached,
          verdicts,
          pass: verdicts.every((v) => v.pass),
        })
      }
      const passRate = attempts.filter((a) => a.pass).length / attempts.length
      // compared at two decimals, so 2 out of 3 meets the 0.67 people write
      const result = {
        case: c.id,
        target: target.id,
        attempts,
        passRate,
        pass: Math.round(passRate * 100) / 100 >= suite.threshold,
      }
      opts.onResult?.(result)
      return result
    }),
  )
  const startedAt = (opts.now ?? (() => new Date()))().toISOString()
  const results = await pool(jobs, opts.concurrency ?? 4)
  const passed = results.filter((r) => r.pass).length
  return {
    version: 1,
    suite: relative(process.cwd(), suite.file).replaceAll('\\', '/'),
    prompt: {
      file: relative(process.cwd(), suite.promptFile).replaceAll('\\', '/'),
      sha256: sha(suite.prompt),
    },
    startedAt,
    repeat: suite.repeat,
    threshold: suite.threshold,
    results,
    summary: { cases: results.length, passed, failed: results.length - passed },
  }
}
