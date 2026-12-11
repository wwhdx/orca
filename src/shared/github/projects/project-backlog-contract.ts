import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const GITHUB_PROJECT_BACKLOG_PLUGIN = 'local.github-project-hierarchy'
export const GITHUB_PROJECT_BACKLOG_REQUEST = 'gh:projectBacklog'
export const GITHUB_PROJECT_BACKLOG_CHANGED = 'gh:projectBacklogChanged'

const id = lazyZodSchema(() => z.string().min(1).max(256))
const scope = { projectId: id }

export const projectBacklogRequestSchema = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.object({ ...scope, action: z.literal('state') }).strict(),
    z.object({ ...scope, action: z.literal('full') }).strict(),
    z.object({ ...scope, action: z.literal('dismiss'), planId: id }).strict(),
    z
      .object({
        ...scope,
        action: z.literal('tasks'),
        planId: id,
        offset: z.int().nonnegative(),
        revision: id.optional()
      })
      .strict(),
    z
      .object({
        ...scope,
        action: z.literal('apply'),
        planId: id,
        moveIds: z.array(id).max(5000),
        groupTitles: z.array(z.string().min(1).max(80)).max(5000)
      })
      .strict()
  ])
)

const groupSchema = lazyZodSchema(() => z.object({ title: z.string(), rootIds: z.array(id) }))
const planSchema = lazyZodSchema(() =>
  z.object({
    id,
    summary: z.string(),
    anchorId: id.nullable(),
    groups: z.array(groupSchema),
    moves: z.array(
      z.object({
        issueId: id,
        fromParentId: id.nullable(),
        parentId: id.nullable(),
        reason: z.string()
      })
    )
  })
)
const taskSchema = lazyZodSchema(() =>
  z.object({
    id,
    ref: z.string(),
    title: z.string(),
    kind: z.enum(['issue', 'draft']),
    parentId: id.nullable(),
    parentTitle: z.string().nullable()
  })
)
const mutationSchema = lazyZodSchema(() => z.object({ id, issueIds: z.array(id) }))
const stateSchema = lazyZodSchema(() =>
  z.object({
    connected: z.boolean(),
    busy: z.enum(['connect', 'refresh', 'auto', 'full', 'queue', 'apply', 'dismiss']).nullable(),
    fullRequested: z.boolean(),
    error: z.string().nullable(),
    groups: z.array(groupSchema),
    full: planSchema.nullable(),
    suggestions: z.array(z.object({ plan: planSchema, title: z.string() })),
    taskCount: z.int().nonnegative(),
    mutation: mutationSchema.nullable(),
    applyResult: z
      .object({
        planId: id,
        appliedIds: z.array(id),
        failedId: id.nullable(),
        pendingIds: z.array(id),
        groupsSaved: z.boolean()
      })
      .nullable()
  })
)

export const projectBacklogChangeSchema = lazyZodSchema(() =>
  z.object({ projectId: id.nullable(), mutation: mutationSchema.nullable() })
)
export const projectBacklogWorkerReplySchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('state'), state: stateSchema }),
    z.object({
      kind: z.literal('tasks'),
      tasks: z.array(taskSchema),
      revision: id,
      nextOffset: z.int().nonnegative().nullable()
    }),
    z.object({ kind: z.literal('accepted') })
  ])
)

export type GitHubProjectBacklogRequest = z.infer<typeof projectBacklogRequestSchema>
export type GitHubProjectBacklogGroup = z.infer<typeof groupSchema>
export type GitHubProjectBacklogPlan = z.infer<typeof planSchema>
export type GitHubProjectBacklogTask = z.infer<typeof taskSchema>
export type GitHubProjectBacklogState = z.infer<typeof stateSchema>
export type GitHubProjectBacklogChange = z.infer<typeof projectBacklogChangeSchema>
export type GitHubProjectBacklogReply =
  | z.infer<typeof projectBacklogWorkerReplySchema>
  | {
      kind: 'unavailable'
      reason: 'plugin' | 'authentication' | 'platform' | 'request'
      message?: string
    }
