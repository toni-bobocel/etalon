import '@fontsource/spectral/400.css'
import '@fontsource/spectral/400-italic.css'
import '@fontsource/spectral/500.css'
import '@fontsource/spectral/500-italic.css'
import '@fontsource-variable/martian-mono'
import './style.css'

import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import suiteYaml from '../../../examples/support-triage/etalon.yaml?raw'
import p1 from '../../../examples/support-triage/prompts/triage.v1.md?raw'
import p2 from '../../../examples/support-triage/prompts/triage.v2.md?raw'
// The page reads the example's real runs and comment: what it shows is what the CLI wrote.
import comment from '../../../examples/support-triage/runs/comment.md?raw'
import v1 from '../../../examples/support-triage/runs/v1.json'
import v2 from '../../../examples/support-triage/runs/v2.json'

gsap.registerPlugin(ScrollTrigger, SplitText)

type Run = typeof v1
const runs: Record<'v1' | 'v2', { run: Run; prompt: string; file: string }> = {
  v1: { run: v1, prompt: p1, file: 'prompts/triage.v1.md' },
  v2: { run: v2 as Run, prompt: p2, file: 'prompts/triage.v2.md' },
}

const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) =>
  root.querySelector<T>(s) as T
const $$ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => [
  ...root.querySelectorAll<T>(s),
]
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;')

// the messages live in the suite file; a line-by-line read is enough for this one
const messages = new Map<string, string>()
let lastId = ''
for (const line of suiteYaml.split('\n')) {
  const id = line.match(/^\s+- id: (\S+)/)
  if (id?.[1]) lastId = id[1]
  const msg = line.match(/message: "(.*)"/)
  if (msg?.[1] && lastId) messages.set(lastId, msg[1])
}

/* The rule: ten graduations, a needle reading how many cases pass. */

const svg = $<SVGSVGElement>('.rule__svg')
const ns = 'http://www.w3.org/2000/svg'
let needle: SVGLineElement
function drawRule() {
  svg.replaceChildren()
  const w = svg.clientWidth
  const x = (v: number) => 1 + (v / 10) * (w - 2)
  const mk = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(ns, tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
    svg.append(el)
    return el
  }
  mk('line', { x1: 0, x2: w, y1: 60, y2: 60 })
  for (let i = 0; i <= 100; i++) {
    const v = i / 10
    const h = i % 10 === 0 ? 34 : i % 5 === 0 ? 22 : 11
    mk('line', { x1: x(v), x2: x(v), y1: 60 - h, y2: 60, class: 'tick' })
    if (i % 10 === 0) mk('text', { x: x(v), y: 82 }).textContent = String(v)
  }
  needle = mk('line', { x1: 0, x2: 0, y1: 4, y2: 60, class: 'needle' }) as SVGLineElement
  gsap.set(needle, { x: x(reading) })
  return x
}
let reading = 0
let toX = drawRule()
function read(n: number, duration = 1.2) {
  reading = n
  needle.classList.toggle('is-red', n < 10)
  gsap.to(needle, { x: toX(n), duration, ease: 'elastic.out(1, 0.6)' })
  const out = { v: Number($('.rule__n').textContent) }
  gsap.to(out, {
    v: n,
    duration: duration * 0.6,
    ease: 'power2.out',
    onUpdate: () => {
      $('.rule__n').textContent = String(Math.round(out.v))
    },
  })
}
addEventListener('resize', () => {
  toX = drawRule()
})

/* The bench */

let version: 'v1' | 'v2' = 'v1'
function bench(animate: boolean) {
  const { run, prompt, file } = runs[version]
  $('.prompt__name').textContent = file
  $('.prompt__text').textContent = prompt.trim()
  const order = v1.results.map((r) => r.case)
  const list = $('.cases')
  const open = new Set($$('.case.is-open').map((el) => el.dataset.case))
  list.innerHTML = order
    .map((id) => {
      const r = run.results.find((x) => x.case === id)
      if (!r) return ''
      const outs = r.attempts
        .map((a) => {
          const why = a.verdicts
            .filter((v) => !v.pass)
            .map((v) => `${v.check}${'detail' in v && v.detail ? `: ${v.detail}` : ''}`)
          return `<pre class="${a.pass ? '' : 'is-ko'}">${esc(a.output.trim())}</pre>${why.length ? `<em>${esc(why.join('; '))}</em>` : ''}`
        })
        .join('')
      return `<li class="case${r.pass ? '' : ' is-ko'}${open.has(id) ? ' is-open' : ''}" data-case="${id}">
        <button type="button" aria-expanded="${open.has(id)}">
          <span><span class="case__msg">${esc(messages.get(id) ?? id)}</span><span class="case__id">${id}</span></span>
          <span class="case__dots">${r.attempts.map((a) => `<i class="${a.pass ? '' : 'is-ko'}"></i>`).join('')}</span>
          <span class="case__mark">${r.pass ? '✓' : '✗'}</span>
        </button>
        <div class="case__out">${outs}</div>
      </li>`
    })
    .join('')
  const passed = run.summary.passed
  const verdict = $('.verdict')
  verdict.classList.toggle('is-ko', passed < v1.summary.passed)
  $('.verdict__stamp').textContent = passed < v1.summary.passed ? 'blocked' : 'passing'
  $('.verdict__text').textContent =
    passed < v1.summary.passed
      ? `${passed} of ${run.summary.cases}. ${v1.summary.passed - passed} cases that passed now fail, so the rewrite does not merge.`
      : `${passed} of ${run.summary.cases} cases pass, three answers each.`
  if (animate && !calm) {
    gsap.from('.case__dots i', { scale: 0, duration: 0.5, stagger: 0.015, ease: 'back.out(3)' })
    gsap.from('.verdict__stamp', { scale: 1.6, autoAlpha: 0, duration: 0.5, ease: 'power3.out' })
  }
  read(passed)
}

for (const b of $$<HTMLButtonElement>('.switch button')) {
  b.addEventListener('click', () => {
    version = b.dataset.v as 'v1' | 'v2'
    for (const o of $$('.switch button')) o.setAttribute('aria-pressed', String(o === b))
    bench(true)
  })
}
$('.cases').addEventListener('click', (e) => {
  const li = (e.target as Element).closest<HTMLElement>('.case')
  if (!li) return
  const open = li.classList.toggle('is-open')
  $('button', li).setAttribute('aria-expanded', String(open))
})

/* The comment, from the markdown the CLI wrote */

function markdown(md: string) {
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  const lines = md.trim().split('\n')
  const out: string[] = []
  const rows = lines.filter((l) => l.startsWith('|') && !l.startsWith('|---'))
  for (const l of lines) if (l && !l.startsWith('|')) out.push(`<p>${inline(l)}</p>`)
  if (rows.length) {
    const cells = (l: string) =>
      l
        .slice(1, -1)
        .split(' | ')
        .map((c) => c.trim())
    const [head, ...body] = rows
    out.push(
      `<table><thead><tr>${cells(head as string)
        .map((c) => `<th>${inline(c)}</th>`)
        .join('')}</tr></thead><tbody>${body
        .map(
          (r) =>
            `<tr>${cells(r)
              .map((c) => `<td>${inline(c)}</td>`)
              .join('')}</tr>`,
        )
        .join('')}</tbody></table>`,
    )
  }
  return out.join('')
}
$('.comment__body').innerHTML = markdown(comment)

/* Entrances */

document.fonts.ready.then(() => {
  bench(false)
  reading = 0
  const lines = new SplitText('.hero__title .line', { type: 'lines', mask: 'lines' })
  const tl = gsap.timeline({ defaults: { ease: 'expo.out' } })
  tl.from(lines.lines, { yPercent: 110, duration: 1.3, stagger: 0.12 }, 0.1)
    .from('.hero__foot > *', { y: 16, autoAlpha: 0, duration: 1, stagger: 0.1 }, 0.5)
    .from(
      '.rule__svg .tick',
      { scaleY: 0, transformOrigin: '50% 100%', duration: 0.6, stagger: 0.004 },
      0.6,
    )
    .add(() => read(v1.summary.passed, 1.6), 1.1)

  for (const el of $$('h2')) {
    gsap.from(el, {
      y: 30,
      autoAlpha: 0,
      duration: 1,
      ease: 'expo.out',
      scrollTrigger: { trigger: el, start: 'top 85%' },
    })
  }
  gsap.from('.checks__list > div', {
    y: 18,
    autoAlpha: 0,
    duration: 0.8,
    stagger: 0.06,
    ease: 'power3.out',
    scrollTrigger: { trigger: '.checks__list', start: 'top 80%' },
  })
  gsap.from('.comment', {
    y: 40,
    autoAlpha: 0,
    duration: 1,
    ease: 'expo.out',
    scrollTrigger: { trigger: '.comment', start: 'top 85%' },
  })
})
