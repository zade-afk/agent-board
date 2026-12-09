import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { AgentRow, Snapshot, Step } from '../types'

const PANE = 'agent-board'
const steps = atom({ plugin: 'agent-board', key: 'steps' } as const, [])
const snap = atom({ plugin: 'agent-board', key: 'snap' } as const, null)
const title = atom({ plugin: 'agent-board', key: 'title' } as const, 'Session')
const isHidden = atom({ plugin: 'agent-board', key: 'isHidden' } as const, false)

const ACCENT = '#9a8cf6'
const FONT = 'system-ui, -apple-system, Segoe UI, sans-serif'
const END = ['completed', 'failed', 'killed']

let startedAt = 0
let isBusy = false
let stop: { cancel: () => void } | undefined
// Ultracode: asked for in the prompt that started a turn (its agents) or in an
// Agent call's own prompt (that agent, by its description).
const ULTRA = /\bultra-?code\b/i
let isUltraTurn = false
// The main chat's effort, as its last step asked (`turn.step` without an agentId).
let mainEffort = ''
const ultraDescs = new Set<string>()

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const fmtTokens = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`
const fmtTime = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}
const fmtCost = (n: number) => `≈$${n.toFixed(2)}`
const modelName = (id: string) => {
  const m = /(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(id)
  if (!m) return id ? id.replace(/^claude-/, '') : 'model ?'
  const name = (m[1] ?? '').charAt(0).toUpperCase() + (m[1] ?? '').slice(1)
  return `${name} ${m[2]}${m[3] ? '.' + m[3] : ''}`
}
// The effort an agent ran at, as a word and the card's colour: low, medium, high,
// extra (xhigh), max, or ultracode when the agent was asked for ultracode at any
// level. With no effort known, the model picks the colour.
const EFFORT: Record<string, [string, string]> = {
  low: ['low', '#34c27a'],
  medium: ['medium', '#4a90f0'],
  high: ['high', '#d9a441'],
  xhigh: ['extra', '#e8693a'],
  max: ['max', '#e5484d'],
}
const MODEL_COLOR: [RegExp, string][] = [[/haiku/i, '#34c27a'], [/sonnet/i, '#4a90f0'], [/opus/i, '#d9a441'], [/fable/i, '#b46cff']]
const effortOf = (a: AgentRow): [string, string] => {
  if (a.ultra) return ['ultracode', '#c86bff']
  const e = EFFORT[a.effort]
  if (e) return e
  const c = MODEL_COLOR.find(([re]) => re.test(a.model))?.[1] ?? '#9a8cf6'
  return [a.effort, c]
}
// With no job matched, the model picks the look.
const lookOfModel = (model: string) =>
  /haiku/i.test(model) ? 'astronaut' : /sonnet/i.test(model) ? 'racer' : /opus/i.test(model) ? 'conductor' : /fable/i.test(model) ? 'wizard' : 'engineer'
const isDone = (a: AgentRow) => END.includes(a.status)
const progressOf = (a: AgentRow) => (isDone(a) ? 1 : Math.max(0.04, a.ctxPercent / 100))

// Clawd, Claude Code's mascot, from its terminal logo (▐▛███▜▌ / ▝▜█████▛▘ / ▘▘ ▝▝):
// one pixel per quarter block, each run [y, x0, x1]. Pixels are twice as tall as
// wide, as a terminal cell's quarters are.
const CLAWD = '#D97757'
const CLAWD_RUNS: readonly [number, number, number][] = [
  [0, 3, 14],
  [1, 3, 4], [1, 6, 11], [1, 13, 14],
  [2, 1, 16],
  [3, 3, 14],
  [4, 4, 4], [4, 6, 6], [4, 11, 11], [4, 13, 13],
]
// What an agent is doing, read from its type and description: [job, look]. The first
// rule that matches wins, so "fix the failing test" is a fixer, not a tester.
const JOBS: readonly [RegExp, string, string][] = [
  [/^(explore|web-fetch|claude-code-guide)\b/, 'reader', 'reader'],
  [/^plan\b/, 'planner', 'planner'],
  [/\b(fix|bug|debug|repair|broken|crash|error|patch|regress)/, 'fixer', 'fixer'],
  [/\b(test|verify|qa|validat)/, 'tester', 'tester'],
  [/\b(review|audit|inspect|security|critique)/, 'reviewer', 'detective'],
  [/\b(research|investigat|study)/, 'reader', 'reader'],
  [/\b(design|ui|ux|css|style|mockup|layout|figma|logo|icon|colou?r|theme|visual|illustrat)/, 'designer', 'designer'],
  [/\b(plan|architect|outline|roadmap|strategy|specs?\b)/, 'planner', 'planner'],
  [/\b(deploy|ship|release|publish|launch|push|ci)\b/, 'shipper', 'shipper'],
  [/\b(clean|lint|format|tidy|simplif|refactor|dead code)/, 'cleaner', 'cleaner'],
  [/\b(data|analy|metric|chart|sql|query|stats|benchmark|profil)/, 'analyst', 'analyst'],
  [/\b(code|coding|implement|function|class|feature|script|component|api|endpoint|build|program|compile|module|migrat)/, 'coder', 'coder'],
  [/\b(write|draft|poem|haiku|essay|blog|copy|readme|docs?|story|letter|email|translat)/, 'writer', 'writer'],
  [/\b(research|read|search|explor|investigat|find|look|study|summar|learn|fetch|browse)/, 'reader', 'reader'],
]
const jobOf = (a: AgentRow): [string, string] | undefined => {
  const type = (a.type || '').toLowerCase()
  const text = `${type} ${a.desc || ''}`.toLowerCase()
  for (const [re, job, look] of JOBS) if (re.test(re.source.startsWith('^') ? type : text)) return [job, look]
  return undefined
}
const anim = (live: boolean, s: string) => (live ? s : '')
const spin = (live: boolean, values: string, dur: string) =>
  anim(live, `<animateTransform attributeName="transform" type="rotate" values="${values}" dur="${dur}" repeatCount="indefinite"/>`)
const blink = (live: boolean, dur: string, begin = '0s', values = '1;0.15;1') =>
  anim(live, `<animate attributeName="opacity" values="${values}" dur="${dur}" begin="${begin}" repeatCount="indefinite"/>`)

// Each look's props, in body pixels (Clawd is 16 wide and 10 tall; its arms end at
// x 0 and x 16, y 4 to 6; its eyes sit at x 4.5 and 11.5, y 3). `live` adds motion.
const HARD_HAT =
  `<path d="M2.5 -0.2 Q2.5 -5 8 -5 Q13.5 -5 13.5 -0.2 Z" fill="#f2c94c"/><rect x="7.4" y="-5" width="1.2" height="4.8" fill="#d9a92c"/><rect x="0.6" y="-0.9" width="14.8" height="1.1" rx="0.4" fill="#e0b43a"/>`
const WRENCH = `<line x1="15.6" y1="5" x2="19.2" y2="1.4" stroke="#a7b0b8" stroke-width="1.1" stroke-linecap="round"/><path d="M18.4 0.2 a1.6 1.6 0 1 0 2.3 2.3 l-0.9 -0.4 l-0.4 -0.9 Z" fill="#a7b0b8"/>`
const GLASSES =
  `<g fill="#ffffff" fill-opacity="0.16" stroke="#2a2a2a" stroke-width="0.45"><circle cx="4.5" cy="3" r="1.7"/><circle cx="11.5" cy="3" r="1.7"/></g><line x1="6.2" y1="2.7" x2="9.8" y2="2.7" stroke="#2a2a2a" stroke-width="0.45"/>`
const PROPS: Record<string, (live: boolean) => string> = {
  // Coder: headphones on, typing at a laptop whose code lines fill in.
  coder: live =>
    `<path d="M1.6 2 Q1.6 -3.6 8 -3.6 Q14.4 -3.6 14.4 2" fill="none" stroke="#3a3a3a" stroke-width="0.9"/><rect x="0.4" y="0.6" width="1.9" height="3" rx="0.6" fill="#3a3a3a"/><rect x="13.7" y="0.6" width="1.9" height="3" rx="0.6" fill="#3a3a3a"/>` +
    `<rect x="15.6" y="-0.6" width="8.8" height="6.2" rx="0.6" fill="#2b2f3a" stroke="#9aa4b2" stroke-width="0.4"/><rect x="16.3" y="0.1" width="7.4" height="4.8" fill="#0f1419"/>` +
    [[16.9, 0.8, 3.6, '#7ee787'], [17.7, 1.9, 4.8, '#79c0ff'], [17.7, 3.0, 2.6, '#d2a8ff'], [16.9, 4.0, 3.2, '#f2c94c']]
      .map(([x, y, w, c], i) => `<rect x="${x}" y="${y}" width="${w}" height="0.55" fill="${c}">${anim(live, `<animate attributeName="width" values="0;${w};${w}" keyTimes="0;0.6;1" dur="2.4s" begin="${i * 0.6}s" repeatCount="indefinite"/>`)}</rect>`)
      .join('') +
    `<path d="M14.6 5.6 H25.2 L24.4 6.8 H15.4 Z" fill="#9aa4b2"/>`,
  // Designer: a navy beret, a paint palette, and a brush that dabs.
  designer: live =>
    `<g transform="rotate(-8 8 0)"><ellipse cx="7.6" cy="-0.6" rx="6.8" ry="1.9" fill="#3b4cc0"/><rect x="7" y="-3.1" width="0.9" height="1.3" rx="0.3" fill="#3b4cc0"/></g>` +
    `<path d="M16 3.6 C16 -0.2 24.2 -0.6 24.8 3 C25.2 6 21.2 5 21.7 6.8 C22.2 8.4 16 8.2 16 3.6 Z" fill="#e9d3a8"/>` +
    [[18, 2.1, '#e5484d'], [20.4, 1.4, '#f2c94c'], [22.7, 2.6, '#34c27a'], [19.2, 4.4, '#4a90f0']]
      .map(([x, y, c], i) => `<circle cx="${x}" cy="${y}" r="0.85" fill="${c}">${blink(live, '1.6s', `${i * 0.4}s`, '1;0.4;1')}</circle>`)
      .join('') +
    `<g>${spin(live, '0 0.5 5;-18 0.5 5;0 0.5 5', '1s')}<line x1="0.5" y1="5" x2="-2.6" y2="0.8" stroke="#8b5a2b" stroke-width="0.6"/><circle cx="-2.8" cy="0.5" r="0.75" fill="#e5484d"/></g>`,
  // Fixer: the engineer's hard hat and wrench, throwing sparks.
  fixer: live =>
    HARD_HAT +
    `<g>${spin(live, '0 16 5;-35 16 5;0 16 5', '1.2s')}${WRENCH}</g>` +
    ([[22.4, -1.4], [23.4, 1], [21.2, -2.8]] as [number, number][])
      .map(([x, y], i) => `<g opacity="${live ? 0 : 0.8}">${blink(live, '1.2s', `${i * 0.3}s`, '0;1;0')}<line x1="${x - 0.6}" y1="${y}" x2="${x + 0.6}" y2="${y}" stroke="#ffd35a" stroke-width="0.35"/><line x1="${x}" y1="${y - 0.6}" x2="${x}" y2="${y + 0.6}" stroke="#ffd35a" stroke-width="0.35"/></g>`)
      .join(''),
  // Reader: round glasses and an open book whose page turns.
  reader: live =>
    GLASSES +
    `<path d="M15.6 1.2 H25.4 V7.6 H15.6 Z" fill="#8b3a3a"/>` +
    `<path d="M16 1.5 Q18.3 0.6 20.5 1.6 V7.1 Q18.3 6.1 16 7.1 Z" fill="#f4efe2"/><path d="M20.5 1.6 Q22.7 0.6 25 1.5 V7.1 Q22.7 6.1 20.5 7.1 Z" fill="#ffffff"/>` +
    [2.6, 3.6, 4.6, 5.6].map(y => `<rect x="16.8" y="${y}" width="3" height="0.35" fill="#b9b2a2"/><rect x="21.3" y="${y}" width="3" height="0.35" fill="#c9c9c9"/>`).join('') +
    `<g transform="translate(20.5 0)"><g>${anim(live, '<animateTransform attributeName="transform" type="scale" values="1 1;-1 1;-1 1;1 1" keyTimes="0;0.35;0.5;1" dur="3s" repeatCount="indefinite"/>')}<path d="M0 1.6 Q2.2 0.8 4.3 1.6 V7 Q2.2 6.2 0 7 Z" fill="#fbfaf6" stroke="#ddd6c6" stroke-width="0.15" opacity="${live ? 1 : 0}"/></g></g>`,
  // Tester: lab goggles and a flask that bubbles.
  tester: live =>
    `<rect x="0.8" y="2.3" width="14.4" height="0.8" fill="#3a3a3a"/><g fill="#7fe0c8" fill-opacity="0.55" stroke="#2f9e7c" stroke-width="0.4"><rect x="2.5" y="1.5" width="4" height="3" rx="1"/><rect x="9.5" y="1.5" width="4" height="3" rx="1"/></g>` +
    `<path d="M19.6 1.4 L17 7 Q16.8 7.9 17.7 7.9 H23.3 Q24.2 7.9 24 7 L21.4 1.4 Z" fill="#dfefff" fill-opacity="0.3" stroke="#cfe3f0" stroke-width="0.35"/><path d="M18.3 4.6 L17 7 Q16.8 7.9 17.7 7.9 H23.3 Q24.2 7.9 24 7 L22.7 4.6 Z" fill="#34c27a"/><rect x="19.4" y="-1.2" width="2.2" height="2.7" fill="#dfefff" fill-opacity="0.3" stroke="#cfe3f0" stroke-width="0.35"/>` +
    [[19.6, 0.8], [21.2, 1.4], [20.4, 0]]
      .map(([x, d], i) => `<circle cx="${x}" cy="${live ? 6.6 : 5.8 - i * 1.6}" r="${0.45 - i * 0.08}" fill="#bff5dc">${anim(live, `<animate attributeName="cy" values="6.6;-2" dur="1.8s" begin="${d}s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;1;0" dur="1.8s" begin="${d}s" repeatCount="indefinite"/>`)}</circle>`)
      .join(''),
  // Writer: a quill scratching lines onto a sheet of paper.
  writer: live =>
    `<g transform="rotate(6 20 5)"><rect x="16" y="0.6" width="8" height="7.6" rx="0.4" fill="#f4efe2"/>` +
    [1.8, 3.1, 4.4, 5.7].map((y, i) => `<rect x="17" y="${y}" width="${[5.6, 4.8, 5.8, 3.2][i]}" height="0.4" fill="#7a7468">${anim(live, `<animate attributeName="width" values="0;${[5.6, 4.8, 5.8, 3.2][i]};${[5.6, 4.8, 5.8, 3.2][i]}" keyTimes="0;0.5;1" dur="3.2s" begin="${i * 0.8}s" repeatCount="indefinite"/>`)}</rect>`).join('') +
    `</g><g>${spin(live, '0 16.4 5.8;9 16.4 5.8;0 16.4 5.8', '0.7s')}<path d="M16.4 5.8 Q16.6 0 21.6 -4.6 Q20.6 1 16.4 5.8 Z" fill="#f7f7f7" stroke="#bdbdbd" stroke-width="0.2"/><line x1="16.4" y1="5.8" x2="19.8" y2="-2" stroke="#9a9a9a" stroke-width="0.2"/></g>`,
  // Planner: a pencil tucked on the head and a clipboard ticking off a checklist.
  planner: live =>
    `<g transform="rotate(-28 13 -0.4)"><rect x="9.6" y="-1" width="5.2" height="0.9" fill="#f2c94c"/><rect x="9" y="-1" width="0.7" height="0.9" fill="#e58a9a"/><path d="M14.8 -1 L16 -0.55 L14.8 -0.1 Z" fill="#e9d3a8"/></g>` +
    `<rect x="16.2" y="-0.8" width="7.6" height="9.2" rx="0.6" fill="#a0703c"/><rect x="16.8" y="0.3" width="6.4" height="7.6" fill="#ffffff"/><rect x="18.7" y="-1.4" width="2.6" height="1.4" rx="0.3" fill="#8a8a8a"/>` +
    [1.4, 3.6, 5.8].map((y, i) => `<rect x="17.4" y="${y}" width="1.1" height="1.1" fill="none" stroke="#777" stroke-width="0.25"/><path d="M17.5 ${y + 0.55} L17.95 ${y + 1} L18.8 ${y - 0.2}" fill="none" stroke="#34c27a" stroke-width="0.4" opacity="${live ? 0 : 1}">${anim(live, `<animate attributeName="opacity" values="0;0;1;1;0" keyTimes="0;${(0.15 + i * 0.22).toFixed(2)};${(0.22 + i * 0.22).toFixed(2)};0.92;1" dur="3s" repeatCount="indefinite"/>`)}</path><rect x="19.2" y="${y + 0.35}" width="3.4" height="0.4" fill="#c9c9c9"/>`).join(''),
  // Shipper: flight goggles up and a rocket lifting off on a flickering flame.
  shipper: live =>
    `<rect x="1" y="-0.7" width="14" height="0.7" fill="#7a4a24"/><g fill="#9ad5ff" fill-opacity="0.7" stroke="#7a4a24" stroke-width="0.4"><circle cx="5.4" cy="-0.9" r="1.4"/><circle cx="10.6" cy="-0.9" r="1.4"/></g>` +
    `<g>${anim(live, '<animateTransform attributeName="transform" type="translate" values="0 0.6;0 -1.4;0 0.6" dur="1.4s" repeatCount="indefinite"/>')}` +
    `<path d="M19.2 3.6 L20.5 7.6 L21.8 3.6 Z" fill="#f2a93b">${blink(live, '0.25s', '0s', '1;0.45;1')}</path><path d="M19.8 3.6 L20.5 6 L21.2 3.6 Z" fill="#ffe27a"/>` +
    `<path d="M18.6 1.4 L16.9 4.4 H18.6 Z M22.4 1.4 L24.1 4.4 H22.4 Z" fill="#e5484d"/><path d="M20.5 -6.2 Q22.4 -3.6 22.4 1 V3.8 H18.6 V1 Q18.6 -3.6 20.5 -6.2 Z" fill="#f2f2f2"/><circle cx="20.5" cy="-1.2" r="0.95" fill="#4a90f0" stroke="#9aa4b2" stroke-width="0.25"/></g>`,
  // Analyst: an easel chart whose bars grow, and a pointer.
  analyst: live =>
    GLASSES +
    `<line x1="17.6" y1="5" x2="16.6" y2="9.6" stroke="#8b5a2b" stroke-width="0.5"/><line x1="23.4" y1="5" x2="24.4" y2="9.6" stroke="#8b5a2b" stroke-width="0.5"/><rect x="16.4" y="-2.4" width="8.4" height="7.8" rx="0.4" fill="#f7f7f7" stroke="#bdbdbd" stroke-width="0.3"/>` +
    [[17.4, 2.2, '#4a90f0'], [19.4, 3.6, '#34c27a'], [21.4, 5, '#d9a441'], [23.2, 6.2, '#e8693a']]
      .map(([x, h, c], i) => `<rect x="${x}" y="${4.6 - (h as number)}" width="1.2" height="${h}" fill="${c}">${anim(live, `<animate attributeName="height" values="0.3;${h};${h};0.3" keyTimes="0;0.4;0.85;1" dur="2.6s" begin="${i * 0.2}s" repeatCount="indefinite"/><animate attributeName="y" values="${(4.3).toFixed(1)};${(4.6 - (h as number)).toFixed(1)};${(4.6 - (h as number)).toFixed(1)};4.3" keyTimes="0;0.4;0.85;1" dur="2.6s" begin="${i * 0.2}s" repeatCount="indefinite"/>`)}</rect>`)
      .join('') +
    `<g>${spin(live, '0 15.6 5;-10 15.6 5;0 15.6 5', '1.3s')}<line x1="15.6" y1="5" x2="18.4" y2="1.6" stroke="#5a3a1c" stroke-width="0.4"/></g>`,
  // Cleaner: a red bandana and a broom sweeping up dust.
  cleaner: live =>
    `<path d="M1.6 0.6 Q8 -3.2 14.4 0.6 Z" fill="#e5484d"/><circle cx="6" cy="-0.6" r="0.35" fill="#fff"/><circle cx="9.4" cy="-1" r="0.35" fill="#fff"/><path d="M14.2 0.2 L16.2 -0.8 L15.6 1.2 Z" fill="#c13a3e"/>` +
    `<g>${spin(live, '0 15.6 4.6;14 15.6 4.6;0 15.6 4.6', '0.9s')}<line x1="15.4" y1="4.4" x2="21.4" y2="10.4" stroke="#8b5a2b" stroke-width="0.7"/><path d="M20.4 9.4 L23.2 10.8 L22.6 13.6 L18.6 12.6 Z" fill="#e9c46a"/><path d="M19.4 12.8 L19 13.4 M20.6 13.1 L20.4 13.7 M21.8 13.4 L21.7 14" stroke="#c9a24a" stroke-width="0.3"/></g>` +
    [[24.4, 12.6], [25, 10.8], [23.6, 14.2]]
      .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${0.7 - i * 0.12}" fill="#9a9a9a" opacity="${live ? 0 : 0.5}">${blink(live, '0.9s', `${i * 0.25}s`, '0;0.7;0')}</circle>`)
      .join(''),
  // Detective: a dotted brown fedora and a magnifying glass that sweeps.
  detective: live =>
    `<g><rect x="0.5" y="-1.4" width="15" height="1.4" rx="0.5" fill="#7a4a24"/><rect x="3" y="-5" width="10" height="3.8" rx="1.2" fill="#8b5a2b"/><rect x="3" y="-2.4" width="10" height="1" fill="#4e2f16"/>` +
    [4.5, 7, 9.5, 12, 5.8, 8.3, 10.8].map((dx, i) => `<rect x="${dx}" y="${i < 4 ? -4.4 : -3.4}" width="0.7" height="0.7" fill="#c99a6a"/>`).join('') +
    `</g><g>${live ? '<animateTransform attributeName="transform" type="rotate" values="0 16 5;-14 16 5;0 16 5" dur="1.6s" repeatCount="indefinite"/>' : ''}<line x1="15.5" y1="5" x2="18.2" y2="2.2" stroke="#b9c3cc" stroke-width="0.9"/><circle cx="19.6" cy="0.8" r="2" fill="#bfe3ff" fill-opacity="0.35" stroke="#dfe7ee" stroke-width="0.7"/></g>`,
  // Conductor (Opus): a black bow tie and a baton that beats, music notes rising.
  conductor: live =>
    `<rect x="1.6" y="-1" width="12.8" height="1.1" rx="0.4" fill="#1d1d1d"/><rect x="4" y="-6" width="8" height="5.2" rx="0.4" fill="#262626"/><rect x="4" y="-2.4" width="8" height="1" fill="#d9a441"/>` +
    `<path d="M6.2 5.2 L8 6 L6.2 6.8 Z M9.8 5.2 L8 6 L9.8 6.8 Z" fill="#1d1d1d"/><circle cx="8" cy="6" r="0.5" fill="#1d1d1d"/>` +
    `<g>${spin(live, '0 15.6 5;-28 15.6 5;8 15.6 5;0 15.6 5', '1s')}<line x1="15.6" y1="5" x2="21.4" y2="0.6" stroke="#f2f2f2" stroke-width="0.45" stroke-linecap="round"/></g>` +
    ([[21.8, -1.6, 0], [24, 1.4, 0.7], [19.6, -4.2, 1.4]] as [number, number, number][])
      .map(([x, y, d]) => `<g opacity="${live ? 0 : 0.85}">${anim(live, `<animate attributeName="opacity" values="0;1;0" dur="2.1s" begin="${d}s" repeatCount="indefinite"/><animateTransform attributeName="transform" type="translate" values="0 1.5;0 -1.5" dur="2.1s" begin="${d}s" repeatCount="indefinite"/>`)}<ellipse cx="${x}" cy="${y}" rx="0.75" ry="0.55" fill="#f2c94c" transform="rotate(-20 ${x} ${y})"/><line x1="${x + 0.65}" y1="${y}" x2="${x + 0.65}" y2="${y - 2.2}" stroke="#f2c94c" stroke-width="0.3"/><path d="M${x + 0.65} ${y - 2.2} q1 0.4 1 1.3" fill="none" stroke="#f2c94c" stroke-width="0.3"/></g>`)
      .join(''),
  // Wizard (Fable): a tall starry hat and a wand whose star twinkles.
  wizard: live =>
    `<path d="M2.4 0.2 Q6 -4 8.6 -10.2 Q10.6 -4 13.8 0.2 Z" fill="#6b4bd8"/><ellipse cx="8" cy="0.2" rx="7.4" ry="1.2" fill="#5a3cc0"/>` +
    [[6.8, -3.2], [9.6, -5.8], [10.6, -2]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="0.45" fill="#ffe27a">${blink(live, '1.4s', `${i * 0.45}s`, '1;0.25;1')}</circle>`).join('') +
    `<g>${spin(live, '0 15.6 5;-16 15.6 5;0 15.6 5', '1.6s')}<line x1="15.6" y1="5" x2="20" y2="0.8" stroke="#3a2a1a" stroke-width="0.6" stroke-linecap="round"/><g transform="translate(20.5 0.3)"><g>${anim(live, '<animateTransform attributeName="transform" type="scale" values="1;1.5;1" dur="0.9s" repeatCount="indefinite"/>')}<path d="M0 -1.3 L0.35 -0.35 L1.3 0 L0.35 0.35 L0 1.3 L-0.35 0.35 L-1.3 0 L-0.35 -0.35 Z" fill="#ffe27a"/></g></g></g>`,
  // Engineer: a yellow hard hat and a wrench that turns.
  engineer: live => HARD_HAT + `<g>${spin(live, '0 16 5;-35 16 5;0 16 5', '1.2s')}${WRENCH}</g>`,
  // Racer: a red cap with a brim, waving a checkered flag.
  racer: live =>
    `<rect x="3" y="-3.4" width="10" height="3.4" rx="1.4" fill="#e5484d"/><rect x="-1.4" y="-1" width="5" height="1" rx="0.4" fill="#c13a3e"/><rect x="7.5" y="-3.4" width="1" height="3.4" fill="#fff" fill-opacity="0.55"/>` +
    `<line x1="16.6" y1="6.5" x2="16.6" y2="-5" stroke="#c8c8c8" stroke-width="0.6"/><g>${live ? '<animateTransform attributeName="transform" type="skewY" values="0;-12;0" dur="0.8s" repeatCount="indefinite"/>' : ''}` +
    [0, 1, 2].flatMap(cx => [0, 1].map(cy => `<rect x="${16.9 + cx * 1.4}" y="${-5 + cy * 1.4}" width="1.4" height="1.4" fill="${(cx + cy) % 2 ? '#222' : '#f2f2f2'}"/>`)).join('') +
    `</g>`,
  // Astronaut: a glass helmet with a blinking antenna; floats.
  astronaut: live =>
    `<rect x="1" y="-2.6" width="14" height="7.6" rx="2.4" fill="#bfe3ff" fill-opacity="0.22" stroke="#dbe9f5" stroke-width="0.6"/><rect x="2.6" y="-1.6" width="3" height="0.8" rx="0.4" fill="#fff" fill-opacity="0.6"/><line x1="8" y1="-2.6" x2="8" y2="-5.4" stroke="#dbe9f5" stroke-width="0.5"/><circle cx="8" cy="-5.8" r="0.8" fill="#7fd1ff">${live ? '<animate attributeName="opacity" values="1;0.15;1" dur="1s" repeatCount="indefinite"/>' : ''}</circle>`,
}

// Draws Clawd with its body's top-left at (x, y), `pw` px per body pixel (16 wide, 10
// tall, the quarter-block pixels being 1 wide and 2 tall), wearing a look's props.
const crab = (x: number, y: number, pw = 2.4, look = '', live = false) => {
  const rects = CLAWD_RUNS.map(
    ([ry, x0, x1]) => `<rect x="${x0 - 1}" y="${ry * 2}" width="${x1 - x0 + 1 + 0.08}" height="2.08"/>`,
  ).join('')
  const prop = PROPS[look]?.(live) ?? ''
  const float =
    live && look === 'astronaut'
      ? '<animateTransform attributeName="transform" type="translate" values="0 0;0 -1.2;0 0" dur="2.2s" repeatCount="indefinite" additive="sum"/>'
      : live
        ? '<animateTransform attributeName="transform" type="translate" values="0 0;0 -0.4;0 0" dur="0.9s" repeatCount="indefinite" additive="sum"/>'
        : ''
  return `<g transform="translate(${x},${y}) scale(${pw})"><g>${float}<g fill="${CLAWD}" shape-rendering="crispEdges">${rects}</g>${prop}</g></g>`
}

// A fixed scatter of faint dots, the band's track texture.
const sparkle = (x0: number, w: number, y0: number, h: number, isLive: boolean) => {
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  let out = ''
  const n = Math.max(0, Math.floor(w / 4))
  for (let i = 0; i < n; i++) {
    const x = (x0 + rnd() * w).toFixed(1)
    const y = (y0 + 4 + rnd() * (h - 10)).toFixed(1)
    const o = (0.25 + rnd() * 0.5).toFixed(2)
    const s = rnd() < 0.3 ? 3 : 2
    const anim = isLive
      ? `<animate attributeName="opacity" values="${o};0.05;${o}" dur="${(1.2 + rnd() * 1.6).toFixed(2)}s" begin="${(rnd() * 2).toFixed(2)}s" repeatCount="indefinite"/>`
      : ''
    out += `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="#8a8a8a" opacity="${o}">${anim}</rect>`
  }
  return out
}

const svgWrap = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}">${body}</svg>`

const headerSvg = (W: number, name: string, usd: number, tokens: number, ms: number) => {
  const tw = Math.floor((W - 16) / 3)
  const tile = (i: number, label: string, value: string) =>
    `<rect x="${i * (tw + 8)}" y="34" width="${tw}" height="60" rx="10" fill="#222"/><text x="${i * (tw + 8) + 14}" y="54" font-size="12" fill="#9a9a9a">${label}</text><text x="${i * (tw + 8) + 14}" y="82" font-size="20" font-weight="700" fill="#f2f2f2">${esc(value)}</text>`
  return svgWrap(
    W,
    104,
    `<text x="2" y="20" font-size="17" font-weight="700" fill="#f2f2f2">${esc(clip(name, 40))}</text>${tile(0, 'Cost', fmtCost(usd))}${tile(1, 'Tokens', fmtTokens(tokens))}${tile(2, 'Time', fmtTime(ms))}`,
  )
}

// A card is two lines, each kept to the room it has: the task (left of the status
// mark), then its job, model and effort with its stats at the right; the
// progress bar under them. Widths are estimated from a character's average advance.
const CARD_H = 66
const agentSvg = (W: number, a: AgentRow, now: number) => {
  const [effort, color] = effortOf(a)
  const done = isDone(a)
  const waiting = a.status === 'waiting' || a.status === 'idle'
  const barX = 70
  const room = W - barX - 12
  const fill = Math.round(room * progressOf(a))
  const end = done ? a.endTime || now : now
  const status = done
    ? a.status === 'completed'
      ? `<text x="${W - 12}" y="21" font-size="17" text-anchor="end" fill="#34c27a">✓</text>`
      : `<text x="${W - 12}" y="21" font-size="15" text-anchor="end" fill="#e5534b">✖</text>`
    : waiting
      ? `<text x="${W - 12}" y="20" font-size="12" text-anchor="end" fill="#d9a441">⏳ waiting</text>`
      : `<circle cx="${W - 18}" cy="15" r="4" fill="${color}"><animate attributeName="opacity" values="1;0.25;1" dur="1.4s" repeatCount="indefinite"/></circle>`
  const titleRoom = room - (waiting && !done ? 80 : 26)
  const title = clip(a.desc || a.type, Math.max(6, Math.floor(titleRoom / 9.4)))
  const job = jobOf(a)
  // The job, the model in full and the effort keep the line's left; the stats at its
  // right end give way to them, shortening (no ctx, then no "tokens", then cost and
  // time alone) or going. Only where even that leaves too little does the job go.
  const model = modelName(a.model)
  const left = (j: boolean) => `${j && job ? job[0] + ' ' : ''}${model}${effort ? ' · ' + effort : ''}`
  const time = end - a.startTime > 0 ? fmtTime(end - a.startTime) : '—'
  const tries = [
    `ctx ${a.ctxPercent}% · ${fmtTokens(a.tokens)} tokens · ${fmtCost(a.usd)} · ${time}`,
    `${fmtTokens(a.tokens)} tokens · ${fmtCost(a.usd)} · ${time}`,
    `${fmtTokens(a.tokens)} · ${fmtCost(a.usd)} · ${time}`,
    `${fmtCost(a.usd)} · ${time}`,
    time,
  ]
  const fits = (t: string, l: string) => room - (t ? t.length * 6.2 + 14 : 0) >= l.length * 6.9
  const showJob = !!job && room >= left(true).length * 6.9
  const stats = tries.find(t => fits(t, left(showJob))) ?? ''
  const sub =
    (showJob && job ? `<tspan fill="${color}">${esc(job[0])}</tspan> ` : '') +
    `<tspan fill="#d6d6d6">${esc(model)}</tspan>` +
    (effort ? `<tspan fill="#8a8a8a"> · </tspan><tspan fill="${color}">${esc(effort)}</tspan>` : '')
  return svgWrap(
    W,
    CARD_H,
    `${crab(8, 26, 2.4, job ? job[1] : lookOfModel(a.model), !done)}` +
      `<text x="${barX}" y="22" font-size="16" font-weight="700" fill="#f2f2f2">${esc(title)}</text>` +
      `<text x="${barX}" y="42" font-size="13">${sub}</text>` +
      `<text x="${W - 12}" y="42" font-size="12" text-anchor="end" fill="#9a9a9a">${esc(stats)}</text>${status}` +
      `<rect x="${barX}" y="52" width="${room}" height="4" rx="2" fill="#303030"/><rect x="${barX}" y="52" width="${fill}" height="4" rx="2" fill="${color}"/>` +
      `<line x1="0" y1="${CARD_H - 0.5}" x2="${W}" y2="${CARD_H - 0.5}" stroke="#2a2a2a"/>`,
  )
}

// The orchestrator: the main chat, which hands work to the subagents. Its Clawd
// wears its model's look; its line shows the model and effort, then the task
// list's count, its own tokens, cost and working time; its bar the tasks done.
const orchSvg = (W: number, o: { title: string; model: string; effort: string; done: number; total: number; tokens: number; usd: number; ms: number; isWorking: boolean }) => {
  const [word, color] = effortOf({ model: o.model, effort: o.effort, ultra: o.effort === 'ultracode' } as AgentRow)
  const barX = 70
  const room = W - barX - 12
  const fill = Math.round(room * (o.total ? o.done / o.total : o.isWorking ? 0.04 : 0))
  const status = o.isWorking
    ? `<circle cx="${W - 18}" cy="15" r="4" fill="${color}"><animate attributeName="opacity" values="1;0.25;1" dur="1.4s" repeatCount="indefinite"/></circle>`
    : `<text x="${W - 12}" y="20" font-size="12" text-anchor="end" fill="#8a8a8a">idle</text>`
  const model = modelName(o.model)
  const left = `${model}${word ? ' · ' + word : ''}`
  const tasks = o.total ? `Tasks ${o.done}/${o.total} · ` : ''
  const tries = [
    `${tasks}${fmtTokens(o.tokens)} tokens · ${fmtCost(o.usd)} · ${fmtTime(o.ms)}`,
    `${tasks}${fmtTokens(o.tokens)} · ${fmtCost(o.usd)} · ${fmtTime(o.ms)}`,
    `${tasks}${fmtCost(o.usd)} · ${fmtTime(o.ms)}`,
    fmtTime(o.ms),
  ]
  const stats = tries.find(t => room - t.length * 6.2 - 14 >= left.length * 6.9) ?? ''
  const sub = `<tspan fill="#d6d6d6">${esc(model)}</tspan>` + (word ? `<tspan fill="#8a8a8a"> · </tspan><tspan fill="${color}">${esc(word)}</tspan>` : '')
  return svgWrap(
    W,
    CARD_H,
    crab(8, 26, 2.4, lookOfModel(o.model), o.isWorking) +
      `<text x="${barX}" y="22" font-size="16" font-weight="700" fill="#f2f2f2">${esc(clip(o.title, Math.max(6, Math.floor((room - 30) / 9.4))))}</text>` +
      `<text x="${barX}" y="42" font-size="13">${sub}</text>` +
      `<text x="${W - 12}" y="42" font-size="12" text-anchor="end" fill="#9a9a9a">${esc(stats)}</text>${status}` +
      `<rect x="${barX}" y="52" width="${room}" height="4" rx="2" fill="#303030"/><rect x="${barX}" y="52" width="${fill}" height="4" rx="2" fill="${color}"/>`,
  )
}

// The band above the prompt, 28 px tall. `right` is what it shows at its end: the
// percent done, or with nothing to count, the working time. `isSweeping` is work
// going on: a glow runs along the track behind the pill, and the track's dots twinkle.
const BAND_H = 28
const bandSvg = (
  W: number,
  name: string,
  label: string,
  frac: number,
  isFinished: boolean,
  isLive: boolean,
  right = `${Math.round(frac * 100)}%`,
  isSweeping = false,
) => {
  const color = isFinished ? '#34c27a' : label === 'Idle' ? '#5c5c5c' : ACCENT
  const shown = clip(name, 28)
  const H = BAND_H
  const ty = 4
  const th = 20
  const trackX = Math.min(Math.round(W * 0.35), 24 + Math.round(shown.length * 7.6) + 18)
  const trackW = Math.max(80, W - trackX - 64)
  const pillW = Math.min(trackW, 26 + Math.round(label.length * 6.4))
  const fillW = Math.max(pillW, Math.round(trackW * Math.min(1, frac)))
  const dotsW = Math.max(0, Math.min(trackW - fillW - 8, Math.round(trackW * 0.55) - fillW))
  const sweepW = Math.round(trackW * 0.28)
  const sweep = isSweeping
    ? `<clipPath id="ab-track"><rect x="${trackX}" y="${ty}" width="${trackW}" height="${th}" rx="${th / 2}"/></clipPath>` +
      `<linearGradient id="ab-glow"><stop offset="0" stop-color="${color}" stop-opacity="0"/><stop offset="0.5" stop-color="${color}" stop-opacity="0.55"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient>` +
      `<g clip-path="url(#ab-track)"><rect x="${trackX - sweepW}" y="${ty}" width="${sweepW}" height="${th}" fill="url(#ab-glow)"><animate attributeName="x" values="${trackX - sweepW};${trackX + trackW}" dur="1.8s" repeatCount="indefinite"/></rect></g>`
    : ''
  return svgWrap(
    W,
    H,
    `<circle cx="8" cy="${H / 2}" r="4.5" fill="${color}">${isLive ? '<animate attributeName="opacity" values="1;0.35;1" dur="1.4s" repeatCount="indefinite"/>' : ''}</circle>` +
      `<text x="20" y="${H / 2 + 5}" font-size="14" font-weight="700" fill="#f2f2f2">${esc(shown)}</text>` +
      `<rect x="${trackX}" y="${ty}" width="${trackW}" height="${th}" rx="${th / 2}" fill="#2a2a2a"/>` +
      sparkle(trackX + fillW + 6, isSweeping ? trackW - fillW - 12 : dotsW, ty, th, isLive) +
      sweep +
      `<rect x="${trackX}" y="${ty}" width="${fillW}" height="${th}" rx="${th / 2}" fill="${color}"/>` +
      `<text x="${trackX + pillW / 2}" y="${ty + th / 2 + 4}" font-size="12" font-weight="600" text-anchor="middle" fill="#ffffff">${esc(label)}</text>` +
      `<text x="${W - 6}" y="${H / 2 + 5}" font-size="13" text-anchor="end" fill="#9a9a9a">${esc(right)}</text>`,
  )
}

async function refresh($: any) {
  const now = await $.clock.now()
  const [list, usage, prev, mainModel] = await Promise.all([
    $.agent.list(),
    $.session.usage(),
    read($, snap),
    $.session.model().catch(() => ''),
  ])
  const was = new Map<string, AgentRow>((prev?.agents ?? []).map((a: AgentRow) => [a.id, a]))
  const agents: AgentRow[] = list.map((a: any) => {
    const old = was.get(a.id)
    const ended = END.includes(a.status)
    const win = a.contextWindowSize ?? 0
    return {
      id: a.id,
      type: a.type,
      desc: String(a.description || a.label || a.type).replace(/\s+/g, ' ').slice(0, 80),
      status: a.status,
      model: a.model ?? a.lastRequest?.model ?? '',
      // Its own effort, else what its last request carried (the session's).
      effort: String(a.effort ?? a.lastRequest?.effort ?? ''),
      ultra: !!old?.ultra || ultraDescs.has(String(a.description)) || (!old && isUltraTurn),
      tokens: a.tokenCount ?? 0,
      usd: a.cost?.usd ?? 0,
      startTime: a.startTime,
      // An agent first seen already ended (one from before a resume or a reload)
      // ended about when it last asked the model, not now.
      endTime: ended ? (old?.endTime ? old.endTime : old ? now : (a.lastRequest?.at ?? a.startTime)) : 0,
      ctxPercent: win > 0 ? Math.min(100, Math.round(((a.tokenCount ?? 0) / win) * 100)) : 0,
      parentId: a.parentId ?? '',
    }
  })
  // The Time tile counts only working time: while a turn runs or an agent runs or
  // waits on another. A gap longer than a few ticks (a sleep, a reload) adds nothing.
  const isWorking = isBusy || agents.some(a => !END.includes(a.status) && a.status !== 'idle')
  const step = prev?.workAt ? now - prev.workAt : 0
  const workMs = (prev?.workMs ?? 0) + (isWorking && step > 0 && step < 5000 ? step : 0)
  if (agents.some(a => !was.has(a.id)) && prev) await update($, isHidden, () => false)
  const next: Snapshot = {
    now,
    startedAt: usage.startedAt || startedAt,
    isBusy,
    isWorking,
    mainModel: String(mainModel ?? ''),
    mainEffort: mainEffort || prev?.mainEffort || '',
    mainUltra: isUltraTurn || (!!prev?.mainUltra && isBusy),
    workMs,
    workAt: now,
    contextTokens: usage.context.tokens ?? 0,
    usd: usage.cost?.usd ?? 0,
    agents,
  }
  await update($, snap, () => next)
}

async function openPane($: any) {
  await $.ui.open({ id: PANE, title: 'Agents' })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    startedAt = await $.clock.now()
    await $.command.register({ name: 'agent-board', description: 'Open the Agents pane' })
    stop?.cancel()
    stop = $.clock.every(1000, () => void refresh($))
    await refresh($)
    return next(e)
  })

  on('command.run', { command: 'agent-board' }, async $ => {
    await openPane($)
    return { text: 'Agents pane opened.' }
  })

  on('prompt.submit', async ($, e, next) => {
    isBusy = true
    isUltraTurn = ULTRA.test(e.text ?? '')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    isBusy = false
    isUltraTurn = false
    await refresh($)
    return next(e)
  })

  // Notes the main chat's effort from each of its steps, and passes the step on unchanged.
  on('turn.step', async function* ($, e, next) {
    if (!e.agentId && e.effort !== undefined) mainEffort = String(e.effort)
    return yield* next(e)
  })

  // Task progress: TodoWrite, or the app's update_plan tool.
  on('tool.call', async ($, e, next) => {
    const input: any = (e as any).input ?? (e as any).tool_input
    const toSteps = (xs: any[]): Step[] => xs.map(t => ({ content: String(t.content), status: t.status }))
    if (e.tool === 'Agent' && ULTRA.test(`${input?.prompt ?? ''} ${input?.description ?? ''}`)) {
      ultraDescs.add(String(input?.description ?? ''))
    }
    if (e.tool === 'TodoWrite' && Array.isArray(input?.todos)) {
      await update($, steps, () => toSteps(input.todos))
      await update($, isHidden, () => false)
    } else if (String(e.tool).endsWith('update_plan') && input) {
      if (Array.isArray(input.items)) {
        await update($, steps, () => toSteps(input.items))
        await update($, isHidden, () => false)
        if (typeof input.intro === 'string' && input.intro) await update($, title, () => clip(input.intro, 40))
      } else if (input.advance) {
        await update($, steps, list => {
          const i = list.findIndex(s => s.status === 'in_progress')
          return list.map((s, j) =>
            j === i ? { ...s, status: 'completed' } : j === i + 1 && s.status === 'pending' ? { ...s, status: 'in_progress' } : s,
          )
        })
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, steps)
    const s = await read($, snap)
    const hidden = await read($, isHidden)
    const name = await read($, title)
    const agents = s?.agents ?? []
    const live = agents.filter(a => !isDone(a)).length
    // Shown in every session, idle too; drawn from the mod's own state alone, it
    // asks the model nothing.
    if (e.props.hasSurvey || hidden) return next(e)

    let label: string
    let frac: number
    let finished: boolean
    let right: string | undefined
    if (list.length === 0 && agents.length === 0) {
      label = s?.isWorking ? 'Working' : 'Idle'
      frac = 0
      finished = false
      right = fmtTime(s?.workMs ?? 0)
    } else if (list.length > 0) {
      const d = list.filter(x => x.status === 'completed').length
      label = `Tasks ${d}/${list.length}`
      frac = d / list.length
      finished = d === list.length
    } else {
      const d = agents.length - live
      label = `Agents ${d}/${agents.length}`
      frac = d / agents.length
      finished = live === 0
    }
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const crew = (
      <Button key="open" label={`×${agents.length}`} plain onPress={() => void openPane($)} />
    )
    const dismiss = (
      <Button key="dismiss" label="✕" plain role="dismiss" onPress={() => update($, isHidden, () => true)} />
    )
    if (e.surface !== 'terminal' && 'Svg' in ui) {
      const { Svg } = ui
      const width = Math.max(260, Math.min(1600, (e.props.bodyColumns || 100) * 8 - 130))
      return (
        <Box flexDirection="row" alignItems="center" gap={1} borderStyle="round" borderColor={CLAWD} paddingX={1}>
          <Svg
            source={bandSvg(width, name, label, frac, finished, live > 0 || !!s?.isWorking, right, !!s?.isWorking && !finished)}
            alt={`${name}: ${label}`}
            width={width}
            height={BAND_H}
          />
          {crew}
          {dismiss}
        </Box>
      )
    }
    const bar = Math.max(6, Math.min(30, (e.props.bodyColumns || 60) - 40))
    const f = Math.round(frac * bar)
    return (
      <Box flexDirection="row" gap={1}>
        <Text color={finished ? 'green' : 'magenta'}>● {clip(name, 18)}</Text>
        <Text>{'█'.repeat(f)}{'░'.repeat(bar - f)}</Text>
        <Text bold>{label}</Text>
        {right !== undefined && <Text dimColor>{right}</Text>}
        {crew}
        {dismiss}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const s = await read($, snap)
    const name = await read($, title)
    if (!s) return <Text dimColor>Starting…</Text>
    const running = s.agents.filter(a => !isDone(a)).reverse()
    const finished = s.agents.filter(isDone).reverse()
    const tokens = s.contextTokens + s.agents.reduce((n, a) => n + a.tokens, 0)
    const ms = s.workMs ?? 0
    // The orchestrator's own share: the session's figures less its subagents'.
    const list = await read($, steps)
    const orch = {
      title: name,
      model: s.mainModel ?? '',
      effort: s.mainEffort ?? '',
      done: list.filter(x => x.status === 'completed').length,
      total: list.length,
      tokens: s.contextTokens,
      usd: Math.max(0, s.usd - s.agents.reduce((n, a) => n + a.usd, 0)),
      ms,
      isWorking: s.isBusy,
    }
    const orchEffort = s.mainUltra ? 'ultracode' : effortOf({ model: orch.model, effort: orch.effort } as AgentRow)[0]

    if (e.surface !== 'terminal' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(240, Math.min(900, (e.props.bodyColumns || 40) * 8 - 8))
      const card = (a: AgentRow) => (
        <Svg key={a.id} source={agentSvg(W, a, s.now)} alt={`${a.desc}: ${modelName(a.model)}, ${a.status}`} width={W} height={CARD_H} />
      )
      return (
        <Box flexDirection="column" gap={1}>
          <Svg source={headerSvg(W, name, s.usd, tokens, ms)} alt={`${name}: ${fmtCost(s.usd)}, ${fmtTokens(tokens)} tokens, ${fmtTime(ms)}`} width={W} height={104} />
          <Text bold>Orchestrator</Text>
          <Svg
            source={orchSvg(W, { ...orch, effort: s.mainUltra ? 'ultracode' : orch.effort })}
            alt={`Orchestrator: ${modelName(orch.model)}${orchEffort ? ', ' + orchEffort : ''}, ${orch.isWorking ? 'working' : 'idle'}`}
            width={W}
            height={CARD_H}
          />
          {s.agents.length === 0 && <Text dimColor>No subagents yet.</Text>}
          {s.agents.length > 0 && <Text bold>Subagents</Text>}
          {running.length > 0 && <Text dimColor>Running · {running.length}</Text>}
          {running.map(card)}
          {finished.length > 0 && <Text dimColor>Finished · {finished.length}</Text>}
          {finished.map(card)}
        </Box>
      )
    }
    const row = (a: AgentRow) => (
      <Box key={a.id} flexDirection="column" marginBottom={1}>
        <Text bold wrap="truncate-end">
          {isDone(a) ? '✔' : a.status === 'waiting' ? '⏳' : '▶'} {a.desc}
        </Text>
        <Text dimColor wrap="truncate-end">
          {'  '}{jobOf(a) ? `${jobOf(a)?.[0]} ` : ''}{modelName(a.model)}{effortOf(a)[0] ? ` · ${effortOf(a)[0]}` : ''} · ctx {a.ctxPercent}% · {fmtTokens(a.tokens)} {fmtCost(a.usd)} {fmtTime((isDone(a) ? a.endTime || s.now : s.now) - a.startTime)}
        </Text>
      </Box>
    )
    return (
      <Box flexDirection="column">
        <Text bold>{name}</Text>
        <Text dimColor>{fmtCost(s.usd)} · {fmtTokens(tokens)} tokens · {fmtTime(ms)}</Text>
        <Text bold>Orchestrator</Text>
        <Text dimColor wrap="truncate-end">
          {'  '}{orch.isWorking ? '▶' : '·'} {modelName(orch.model)}{orchEffort ? ` · ${orchEffort}` : ''}{orch.total ? ` · Tasks ${orch.done}/${orch.total}` : ''} · {fmtTokens(orch.tokens)} {fmtCost(orch.usd)}
        </Text>
        {s.agents.length > 0 && <Text bold>Subagents</Text>}
        {running.length > 0 && <Text dimColor>Running · {running.length}</Text>}
        {running.map(row)}
        {finished.length > 0 && <Text dimColor>Finished · {finished.length}</Text>}
        {finished.map(row)}
      </Box>
    )
  })
}
