#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { diffRuns } from './diff.js'
import { diffMarkdown, diffText, runHtml } from './report.js'
import type { Run } from './run.js'
import { runSuite } from './run.js'
import { loadSuite, SuiteError } from './suite.js'
import { type Mode, Recorder, ReplayMiss } from './target.js'

const USAGE = `etalon run [suite.yaml] [--prompt file] [--out run.json] [--replay | --fresh] [--concurrency n]
etalon diff base.json head.json [--allow n] [--md comment.md]
etalon report run.json [--html out.html]

Exit codes: 0 fine, 1 a regression past --allow, 2 a usage or suite error.`

const out = (s: string) => process.stdout.write(`${s}\n`)
const err = (s: string) => process.stderr.write(`${s}\n`)

async function write(file: string, body: string) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, body)
}

async function run(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      prompt: { type: 'string' },
      out: { type: 'string' },
      replay: { type: 'boolean' },
      fresh: { type: 'boolean' },
      concurrency: { type: 'string' },
    },
  })
  if (values.replay && values.fresh)
    throw new SuiteError('--replay and --fresh contradict each other')
  const suite = await loadSuite(
    positionals[0] ?? 'etalon.yaml',
    values.prompt ? { prompt: values.prompt } : {},
  )
  const mode: Mode = values.replay ? 'replay' : values.fresh ? 'fresh' : 'live'
  // recordings sit next to the suite, so they are committed with it
  const recorder = new Recorder(join(dirname(suite.file), '.etalon', 'recordings'), mode)
  const result = await runSuite(suite, recorder, {
    concurrency: Number(values.concurrency ?? 4),
    onResult: (r) =>
      out(
        `${r.pass ? '✓' : '✗'} ${r.case} / ${r.target}${suite.repeat > 1 ? `  ${Math.round(r.passRate * 100)}%` : ''}`,
      ),
  })
  out(`\n${result.summary.passed}/${result.summary.cases} passing`)
  const file =
    values.out ??
    join(dirname(suite.file), '.etalon', 'runs', `${result.startedAt.replace(/[:.]/g, '-')}.json`)
  await write(file, `${JSON.stringify(result, null, 2)}\n`)
  out(file)
  return 0
}

const readRun = async (file: string) => JSON.parse(await readFile(file, 'utf8')) as Run

async function diff(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { allow: { type: 'string' }, md: { type: 'string' } },
  })
  const [a, b] = positionals
  if (!a || !b) throw new SuiteError('diff takes two run files')
  const d = diffRuns(await readRun(a), await readRun(b))
  const allow = Number(values.allow ?? 0)
  const text = diffText(d)
  if (text) out(text)
  out(
    `\n${d.before.passed}/${d.before.cases} → ${d.after.passed}/${d.after.cases} passing, ${d.regressed} regressed, ${d.fixed} fixed`,
  )
  if (values.md) await write(values.md, diffMarkdown(d, allow))
  return d.regressed > allow ? 1 : 0
}

async function report(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { html: { type: 'string' } },
  })
  if (!positionals[0]) throw new SuiteError('report takes a run file')
  const r = await readRun(positionals[0])
  const file = values.html ?? positionals[0].replace(/\.json$/, '.html')
  await write(file, runHtml(r))
  out(file)
  return 0
}

const [cmd, ...rest] = process.argv.slice(2)
const commands: Record<string, (a: string[]) => Promise<number>> = { run, diff, report }
const handler = cmd ? commands[cmd] : undefined
if (!handler) {
  err(USAGE)
  process.exit(cmd === '--help' || cmd === '-h' ? 0 : 2)
}
handler(rest).then(
  (code) => process.exit(code),
  (e: unknown) => {
    err(e instanceof Error ? e.message : String(e))
    process.exit(
      e instanceof SuiteError ||
        e instanceof ReplayMiss ||
        (e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')
        ? 2
        : 1,
    )
  },
)
