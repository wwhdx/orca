export type Task = {
  id: string
  ref: string
  title: string
  status: string | null
  kind: 'issue' | 'draft'
  url: string | null
  parentId: string | null
  parentTitle: string | null
}

export type Group = { title: string; rootIds: string[] }

export type Move = {
  issueId: string
  fromParentId: string | null
  parentId: string | null
  reason: string
}

export type Plan = {
  id: string
  anchorId: string | null
  groups: Group[]
  moves: Move[]
  summary: string
}

export type Job = { anchorId: string } & (
  | { status: 'queued' }
  | { status: 'ready'; plan: Plan }
  | { status: 'failed'; error: string }
)

export type View = {
  projectUrl: string | null
  projectTitle: string | null
  checkedAt: number | null
  busy: 'connect' | 'refresh' | 'auto' | 'full' | 'queue' | 'apply' | 'dismiss' | null
  fullRequested: boolean
  error: string | null
  monitorError: string | null
  tasks: Task[]
  jobs: Job[]
  full: Plan | null
  groups: Group[]
  applyResult: {
    planId: string
    appliedIds: string[]
    failedId: string | null
    pendingIds: string[]
    groupsSaved: boolean
  } | null
}

type Accepted = { accepted: boolean }

declare module 'orca' {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests {
    'hierarchy.view': { input: Record<string, never>; output: View }
    'hierarchy.connect': { input: { url: string }; output: Accepted }
    'hierarchy.refresh': { input: Record<string, never>; output: Accepted }
    'hierarchy.full': { input: Record<string, never>; output: Accepted }
    'hierarchy.analyze': { input: { anchorId: string }; output: Accepted }
    'hierarchy.apply': {
      input: { id: string; moveIds: string[]; groupTitles: string[] }
      output: Accepted
    }
    'hierarchy.dismiss': { input: { id: string }; output: Accepted }
  }
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginPanelEvents {
    'hierarchy.changed': Record<string, never>
  }
}
