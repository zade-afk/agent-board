export type Step = { content: string; status: 'pending' | 'in_progress' | 'completed' }
export type AgentRow = {
  id: string
  type: string
  desc: string
  status: string
  model: string
  effort: string
  /** Asked for ultracode; absent in a snapshot from before 1.2. */
  ultra?: boolean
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
  /** A turn or an agent was working at this snapshot; absent before 1.3. */
  isWorking?: boolean
  /** The main chat's model, as `/model` shows it; absent before 1.4. */
  mainModel?: string
  /** The main chat's effort, from its last step; absent before 1.5. */
  mainEffort?: string
  /** The main chat's turn asked for ultracode; absent before 1.5. */
  mainUltra?: boolean
  /** Working time so far, the Time tile; absent before 1.3. */
  workMs?: number
  /** When `workMs` was last counted. */
  workAt?: number
  contextTokens: number
  usd: number
  agents: AgentRow[]
}

declare module 'claude-code' {
  interface PluginState {
    'agent-board': { steps: Step[]; snap: Snapshot | null; title: string; isHidden: boolean }
  }
}
