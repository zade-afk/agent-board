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
// The tier sets a card's colour and its Clawd's look: Opus at xhigh or max is heavy
// (detective), other Opus careful (engineer), Sonnet medium (racer), Haiku light (astronaut).
const tierOf = (model: string, effort = ''): [string, string] =>
  /opus|fable/i.test(model)
    ? /xhigh|max/i.test(effort) ? ['heavy', '#e8693a'] : ['careful', '#d9a441']
    : /sonnet/i.test(model) ? ['medium', '#4a90f0'] : /haiku/i.test(model) ? ['light', '#34c27a'] : ['careful', '#d9a441']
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
// Each tier's prop, in body pixels (Clawd is 16 wide and 10 tall; its right arm
// ends at x 16, y 4 to 6). `live` adds the prop's motion.
const PROPS: Record<string, (live: boolean) => string> = {
  // Detective: a dotted brown fedora and a magnifying glass that sweeps.
  heavy: live =>
    `<g><rect x="0.5" y="-1.4" width="15" height="1.4" rx="0.5" fill="#7a4a24"/><rect x="3" y="-5" width="10" height="3.8" rx="1.2" fill="#8b5a2b"/><rect x="3" y="-2.4" width="10" height="1" fill="#4e2f16"/>` +
    [4.5, 7, 9.5, 12, 5.8, 8.3, 10.8].map((dx, i) => `<rect x="${dx}" y="${i < 4 ? -4.4 : -3.4}" width="0.7" height="0.7" fill="#c99a6a"/>`).join('') +
    `</g><g>${live ? '<animateTransform attributeName="transform" type="rotate" values="0 16 5;-14 16 5;0 16 5" dur="1.6s" repeatCount="indefinite"/>' : ''}<line x1="15.5" y1="5" x2="18.2" y2="2.2" stroke="#b9c3cc" stroke-width="0.9"/><circle cx="19.6" cy="0.8" r="2" fill="#bfe3ff" fill-opacity="0.35" stroke="#dfe7ee" stroke-width="0.7"/></g>`,
  // Engineer: a yellow hard hat and a wrench that turns.
  careful: live =>
    `<path d="M2.5 -0.2 Q2.5 -5 8 -5 Q13.5 -5 13.5 -0.2 Z" fill="#f2c94c"/><rect x="7.4" y="-5" width="1.2" height="4.8" fill="#d9a92c"/><rect x="0.6" y="-0.9" width="14.8" height="1.1" rx="0.4" fill="#e0b43a"/>` +
    `<g>${live ? '<animateTransform attributeName="transform" type="rotate" values="0 16 5;-35 16 5;0 16 5" dur="1.2s" repeatCount="indefinite"/>' : ''}<line x1="15.6" y1="5" x2="19.2" y2="1.4" stroke="#a7b0b8" stroke-width="1.1" stroke-linecap="round"/><path d="M18.4 0.2 a1.6 1.6 0 1 0 2.3 2.3 l-0.9 -0.4 l-0.4 -0.9 Z" fill="#a7b0b8"/></g>`,
  // Racer: a red cap with a brim, waving a checkered flag.
  medium: live =>
    `<rect x="3" y="-3.4" width="10" height="3.4" rx="1.4" fill="#e5484d"/><rect x="-1.4" y="-1" width="5" height="1" rx="0.4" fill="#c13a3e"/><rect x="7.5" y="-3.4" width="1" height="3.4" fill="#fff" fill-opacity="0.55"/>` +
    `<line x1="16.6" y1="6.5" x2="16.6" y2="-5" stroke="#c8c8c8" stroke-width="0.6"/><g>${live ? '<animateTransform attributeName="transform" type="skewY" values="0;-12;0" dur="0.8s" repeatCount="indefinite"/>' : ''}` +
    [0, 1, 2].flatMap(cx => [0, 1].map(cy => `<rect x="${16.9 + cx * 1.4}" y="${-5 + cy * 1.4}" width="1.4" height="1.4" fill="${(cx + cy) % 2 ? '#222' : '#f2f2f2'}"/>`)).join('') +
    `</g>`,
  // Astronaut: a glass helmet with a blinking antenna; floats.
  light: live =>
    `<rect x="1" y="-2.6" width="14" height="7.6" rx="2.4" fill="#bfe3ff" fill-opacity="0.22" stroke="#dbe9f5" stroke-width="0.6"/><rect x="2.6" y="-1.6" width="3" height="0.8" rx="0.4" fill="#fff" fill-opacity="0.6"/><line x1="8" y1="-2.6" x2="8" y2="-5.4" stroke="#dbe9f5" stroke-width="0.5"/><circle cx="8" cy="-5.8" r="0.8" fill="#7fd1ff">${live ? '<animate attributeName="opacity" values="1;0.15;1" dur="1s" repeatCount="indefinite"/>' : ''}</circle>`,
}

// Draws Clawd with its body's top-left at (x, y), `pw` px per body pixel (16 wide, 10
// tall, the quarter-block pixels being 1 wide and 2 tall), with a tier's prop.
const crab = (x: number, y: number, pw = 2.4, tier = '', live = false) => {
  const rects = CLAWD_RUNS.map(
    ([ry, x0, x1]) => `<rect x="${x0 - 1}" y="${ry * 2}" width="${x1 - x0 + 1 + 0.08}" height="2.08"/>`,
  ).join('')
  const prop = PROPS[tier]?.(live) ?? ''
  const float =
    live && tier === 'light'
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

const agentSvg = (W: number, a: AgentRow, now: number) => {
  const [tier, color] = tierOf(a.model, a.effort)
  const done = isDone(a)
  const waiting = a.status === 'waiting' || a.status === 'idle'
  const barX = 70
  const barW = W - barX - 12
  const fill = Math.round(barW * progressOf(a))
  const end = done ? a.endTime || now : now
  const status = done
    ? a.status === 'completed'
      ? `<text x="${W - 12}" y="22" font-size="17" text-anchor="end" fill="#34c27a">✓</text>`
      : `<text x="${W - 12}" y="22" font-size="15" text-anchor="end" fill="#e5534b">✖</text>`
    : waiting
      ? `<text x="${W - 12}" y="21" font-size="12" text-anchor="end" fill="#d9a441">⏳ waiting</text>`
      : `<circle cx="${W - 18}" cy="16" r="4" fill="${color}"><animate attributeName="opacity" values="1;0.25;1" dur="1.4s" repeatCount="indefinite"/></circle>`
  const sub = `<tspan fill="${color}">${tier}</tspan> <tspan fill="#a8a8a8">${esc(modelName(a.model))}${a.effort ? ' · ' + esc(a.effort) : ''}</tspan>`
  const stats = `ctx ${a.ctxPercent}% · ${fmtTokens(a.tokens)} ${fmtCost(a.usd)} ${fmtTime(end - a.startTime)}`
  return svgWrap(
    W,
    66,
    `${crab(8, 26, 2.4, tier, !done)}<text x="${barX}" y="22" font-size="16" font-weight="700" fill="#f2f2f2">${esc(clip(a.desc || a.type, Math.max(12, Math.floor(W / 11))))}</text><text x="${barX}" y="42" font-size="13">${sub}</text><text x="${W - 12}" y="42" font-size="12" text-anchor="end" fill="#9a9a9a">${esc(stats)}</text>${status}<rect x="${barX}" y="52" width="${barW}" height="4" rx="2" fill="#303030"/><rect x="${barX}" y="52" width="${fill}" height="4" rx="2" fill="${color}"/><line x1="0" y1="65.5" x2="${W}" y2="65.5" stroke="#2a2a2a"/>`,
  )
}

const bandSvg = (W: number, name: string, label: string, frac: number, isFinished: boolean, isLive: boolean) => {
  const color = isFinished ? '#34c27a' : ACCENT
  const shown = clip(name, 28)
  const trackX = Math.min(Math.round(W * 0.35), 40 + Math.round(shown.length * 9.6) + 26)
  const trackW = Math.max(80, W - trackX - 96)
  const H = 40
  const ty = 6
  const th = 28
  const pillW = Math.min(trackW, 32 + Math.round(label.length * 7.6))
  const fillW = Math.max(pillW, Math.round(trackW * Math.min(1, frac)))
  const dotsW = Math.max(0, Math.min(trackW - fillW - 8, Math.round(trackW * 0.55) - fillW))
  return svgWrap(
    W,
    H,
    `<circle cx="10" cy="${H / 2}" r="6" fill="${color}"/>` +
      `<text x="28" y="${H / 2 + 6}" font-size="18" font-weight="700" fill="#f2f2f2">${esc(shown)}</text>` +
      `<rect x="${trackX}" y="${ty}" width="${trackW}" height="${th}" rx="${th / 2}" fill="#2a2a2a"/>` +
      sparkle(trackX + fillW + 6, dotsW, ty, th, isLive) +
      `<rect x="${trackX}" y="${ty}" width="${fillW}" height="${th}" rx="${th / 2}" fill="${color}"/>` +
      `<text x="${trackX + pillW / 2}" y="${ty + th / 2 + 5}" font-size="15" font-weight="600" text-anchor="middle" fill="#ffffff">${esc(label)}</text>` +
      `<text x="${W - 46}" y="${H / 2 + 6}" font-size="17" text-anchor="end" fill="#9a9a9a">${Math.round(frac * 100)}%</text>` +
      crab(W - 34, 14, 1.6),
  )
}

async function refresh($: any) {
  const now = await $.clock.now()
  const [list, usage, prev] = await Promise.all([$.agent.list(), $.session.usage(), read($, snap)])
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
      model: a.model ?? '',
      effort: a.effort === undefined ? '' : String(a.effort),
      tokens: a.tokenCount ?? 0,
      usd: a.cost?.usd ?? 0,
      startTime: a.startTime,
      endTime: ended ? (old && old.endTime ? old.endTime : now) : 0,
      ctxPercent: win > 0 ? Math.min(100, Math.round(((a.tokenCount ?? 0) / win) * 100)) : 0,
      parentId: a.parentId ?? '',
    }
  })
  const next: Snapshot = {
    now,
    startedAt: usage.startedAt || startedAt,
    isBusy,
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
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    isBusy = false
    await refresh($)
    return next(e)
  })

  // Task progress: TodoWrite, or the app's update_plan tool.
  on('tool.call', async ($, e, next) => {
    const input: any = (e as any).input ?? (e as any).tool_input
    const toSteps = (xs: any[]): Step[] => xs.map(t => ({ content: String(t.content), status: t.status }))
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
    if (e.props.hasSurvey || hidden || (list.length === 0 && agents.length === 0)) return next(e)

    let label: string
    let frac: number
    let finished: boolean
    if (list.length > 0) {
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
          <Svg source={bandSvg(width, name, label, frac, finished, live > 0 || !!s?.isBusy)} alt={`${name}: ${label}`} width={width} height={40} />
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
    const ms = s.now - s.startedAt

    if (e.surface !== 'terminal' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(240, Math.min(900, (e.props.bodyColumns || 40) * 8 - 8))
      const card = (a: AgentRow) => (
        <Svg key={a.id} source={agentSvg(W, a, s.now)} alt={`${a.desc}: ${modelName(a.model)}, ${a.status}`} width={W} height={66} />
      )
      return (
        <Box flexDirection="column" gap={1}>
          <Svg source={headerSvg(W, name, s.usd, tokens, ms)} alt={`${name}: ${fmtCost(s.usd)}, ${fmtTokens(tokens)} tokens, ${fmtTime(ms)}`} width={W} height={104} />
          {s.agents.length === 0 && <Text dimColor>No agents yet.</Text>}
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
          {'  '}{tierOf(a.model, a.effort)[0]} {modelName(a.model)}{a.effort ? ` · ${a.effort}` : ''} · ctx {a.ctxPercent}% · {fmtTokens(a.tokens)} {fmtCost(a.usd)} {fmtTime((isDone(a) ? a.endTime || s.now : s.now) - a.startTime)}
        </Text>
      </Box>
    )
    return (
      <Box flexDirection="column">
        <Text bold>{name}</Text>
        <Text dimColor>{fmtCost(s.usd)} · {fmtTokens(tokens)} tokens · {fmtTime(ms)}</Text>
        {running.length > 0 && <Text dimColor>Running · {running.length}</Text>}
        {running.map(row)}
        {finished.length > 0 && <Text dimColor>Finished · {finished.length}</Text>}
        {finished.map(row)}
      </Box>
    )
  })
}
