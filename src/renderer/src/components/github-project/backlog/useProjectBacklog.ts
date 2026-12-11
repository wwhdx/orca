import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import type {
  GitHubProjectBacklogChange,
  GitHubProjectBacklogReply,
  GitHubProjectBacklogRequest
} from '../../../../../shared/github/projects/project-backlog-contract'

const unavailable: GitHubProjectBacklogReply = { kind: 'unavailable', reason: 'plugin' }
const invalidatedMutations = new Map<string, string>()

export function invalidateProjectRelationships(
  { projectId, mutation }: GitHubProjectBacklogChange,
  keepKey: string | null
): boolean {
  if (!projectId || !mutation || invalidatedMutations.get(projectId) === mutation.id) {
    return false
  }
  invalidatedMutations.set(projectId, mutation.id)
  useAppStore.setState((state) => {
    const cache = Object.fromEntries(
      Object.entries(state.projectViewCache).filter(
        ([key, entry]) =>
          key === keepKey ||
          !key.startsWith('github-project:local:') ||
          entry.data?.project.id !== projectId
      )
    )
    return { projectViewCache: cache }
  })
  return true
}

export async function requestProjectBacklog(
  request: GitHubProjectBacklogRequest
): Promise<GitHubProjectBacklogReply> {
  try {
    return (await window.api.plugins?.projectBacklog?.(request)) ?? unavailable
  } catch {
    return unavailable
  }
}

type ProjectState = Extract<GitHubProjectBacklogReply, { kind: 'state' | 'unavailable' }>

export function useProjectBacklog(
  projectId: string | null,
  onChange: (change: GitHubProjectBacklogChange) => void
): {
  reply: ProjectState | null
  refresh: () => void
} {
  const [stored, setStored] = useState<{ projectId: string; reply: ProjectState } | null>(null)
  const reload = useRef<(() => void) | null>(null)
  const refresh = useCallback(() => reload.current?.(), [])

  useEffect(() => window.api.plugins?.onProjectBacklogChanged?.(onChange), [onChange])

  useEffect(() => {
    if (!projectId) {
      return
    }
    let active = true
    let reading = false
    let dirty = false
    const read = (): void => {
      if (reading) {
        dirty = true
        return
      }
      reading = true
      void requestProjectBacklog({ action: 'state', projectId }).then((reply) => {
        if (!active) {
          return
        }
        reading = false
        if (reply.kind === 'state' || reply.kind === 'unavailable') {
          setStored({ projectId, reply })
          if (reply.kind === 'state') {
            onChange({ projectId, mutation: reply.state.mutation })
          }
        }
        if (dirty) {
          dirty = false
          read()
        }
      })
    }
    reload.current = read
    const stopWorker = window.api.plugins?.onProjectBacklogChanged?.(read)
    const stopPlugins = window.api.plugins?.onChanged?.(read)
    read()
    return () => {
      active = false
      reload.current = null
      stopWorker?.()
      stopPlugins?.()
    }
  }, [onChange, projectId])

  return { reply: stored?.projectId === projectId ? stored.reply : null, refresh }
}
