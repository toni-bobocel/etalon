import type { Diff } from './diff.js'
import type { Run } from './run.js'

const pct = (n: number | undefined) => (n === undefined ? '' : `${Math.round(n * 100)}%`)
const cell = (s: string) => s.replaceAll('|', '\\|').replaceAll('\n', ' ')

/** Markdown for a pull request comment: the verdict first, then only what moved. */
export function diffMarkdown(d: Diff, allow = 0): string {
  const blocked = d.regressed > allow
  const head = blocked
    ? `**Blocked.** ${d.regressed} case${d.regressed === 1 ? '' : 's'} got worse.`
    : d.regressed
      ? `**Allowed.** ${d.regressed} regression${d.regressed === 1 ? '' : 's'}, within the ${allow} permitted.`
      : '**No regressions.**'
  const lines = [
    head,
    '',
    `${d.before.passed}/${d.before.cases} → ${d.after.passed}/${d.after.cases} passing`,
  ]
  const moved = d.rows.filter((r) => r.change !== 'passing')
  if (moved.length) {
    lines.push('', '| case | target | change | before | after | why |', '|---|---|---|---|---|---|')
    for (const r of moved) {
      lines.push(
        `| ${cell(r.case)} | ${cell(r.target)} | ${r.change} | ${pct(r.before)} | ${pct(r.after)} | ${cell(r.why ?? '')} |`,
      )
    }
  }
  return `${lines.join('\n')}\n`
}

export function diffText(d: Diff): string {
  const w = Math.max(4, ...d.rows.map((r) => r.case.length + r.target.length + 3))
  const sign: Record<string, string> = {
    regressed: '✗',
    fixed: '✓',
    failing: '·',
    passing: ' ',
    added: '+',
    removed: '-',
  }
  return d.rows
    .filter((r) => r.change !== 'passing')
    .map(
      (r) =>
        `${sign[r.change]} ${`${r.case} / ${r.target}`.padEnd(w)}  ${r.change.padEnd(9)} ${pct(r.before).padStart(4)} → ${pct(r.after).padEnd(4)}  ${r.why ?? ''}`,
    )
    .join('\n')
}

const esc = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** One self-contained page per run, for when a reviewer wants to read the outputs themselves. */
export function runHtml(run: Run): string {
  const rows = run.results
    .map((r) => {
      const outs = r.attempts
        .map((a) => {
          const fails = a.verdicts
            .filter((v) => !v.pass)
            .map((v) => `${v.check}${v.detail ? `: ${v.detail}` : ''}`)
          return `<details><summary>${a.pass ? 'pass' : 'fail'} · ${a.ms} ms${a.cached ? ' · recorded' : ''}${fails.length ? ` · ${esc(fails.join('; '))}` : ''}</summary><pre>${esc(a.output)}</pre></details>`
        })
        .join('')
      return `<tr class="${r.pass ? 'ok' : 'ko'}"><td>${esc(r.case)}</td><td>${esc(r.target)}</td><td>${pct(r.passRate)}</td><td>${outs}</td></tr>`
    })
    .join('\n')
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>etalon · ${esc(run.prompt.file)}</title>
<style>
body{font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;margin:2rem;color:#16201c;background:#f5f4ef}
h1{font-size:15px;font-weight:600}table{border-collapse:collapse;width:100%}td{border-top:1px solid #d8d6cc;padding:.5rem;vertical-align:top}
tr.ko td:first-child{color:#b3261e}pre{white-space:pre-wrap;background:#fff;padding:.5rem;margin:.25rem 0 .5rem}summary{cursor:pointer}
</style>
<h1>${esc(run.prompt.file)} · ${run.summary.passed}/${run.summary.cases} passing · ${esc(run.startedAt)}</h1>
<table>${rows}</table></html>
`
}
