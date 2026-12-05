import type { Result, Run } from './run.js'

export type Change = 'regressed' | 'fixed' | 'failing' | 'passing' | 'added' | 'removed'

export interface Row {
  case: string
  target: string
  change: Change
  before?: number
  after?: number
  /** the first failing check of the new run, to say why without opening the JSON */
  why?: string
}

export interface Diff {
  rows: Row[]
  regressed: number
  fixed: number
  before: { passed: number; cases: number }
  after: { passed: number; cases: number }
}

const key = (r: Result) => `${r.case}\u0000${r.target}`

function reason(r: Result): string | undefined {
  for (const a of r.attempts) {
    const v = a.verdicts.find((x) => !x.pass)
    if (v) return v.detail ? `${v.check}: ${v.detail}` : v.check
  }
  return undefined
}

export function diffRuns(base: Run, head: Run): Diff {
  const before = new Map(base.results.map((r) => [key(r), r]))
  const after = new Map(head.results.map((r) => [key(r), r]))
  const rows: Row[] = []
  for (const [k, h] of after) {
    const b = before.get(k)
    const why = h.pass ? undefined : reason(h)
    if (!b) {
      rows.push({
        case: h.case,
        target: h.target,
        change: 'added',
        after: h.passRate,
        ...(why ? { why } : {}),
      })
      continue
    }
    const change: Change =
      b.pass && !h.pass ? 'regressed' : !b.pass && h.pass ? 'fixed' : h.pass ? 'passing' : 'failing'
    rows.push({
      case: h.case,
      target: h.target,
      change,
      before: b.passRate,
      after: h.passRate,
      ...(why ? { why } : {}),
    })
  }
  for (const [k, b] of before) {
    if (!after.has(k))
      rows.push({ case: b.case, target: b.target, change: 'removed', before: b.passRate })
  }
  const order: Change[] = ['regressed', 'failing', 'added', 'fixed', 'removed', 'passing']
  rows.sort(
    (a, b) => order.indexOf(a.change) - order.indexOf(b.change) || a.case.localeCompare(b.case),
  )
  return {
    rows,
    regressed: rows.filter((r) => r.change === 'regressed').length,
    fixed: rows.filter((r) => r.change === 'fixed').length,
    before: { passed: base.summary.passed, cases: base.summary.cases },
    after: { passed: head.summary.passed, cases: head.summary.cases },
  }
}
