export type Step = { content: string; status: 'pending' | 'in_progress' | 'completed' }
export type AgentRow = {
  id: string
  type: string
  desc: string
  status: string
  model: string
  effort: string
  tokens: number
  usd: number
  startTime: number
  endTime: number
  ctxPercent: number
  parentId: string
}
export type Snapshot = {
  now: number
  startedAt: number
  isBusy: boolean
  contextTokens: number
  usd: number
  agents: AgentRow[]
}

declare module 'claude-code' {
  interface PluginState {
    'agent-board': { steps: Step[]; snap: Snapshot | null; title: string; isHidden: boolean }
  }
}
