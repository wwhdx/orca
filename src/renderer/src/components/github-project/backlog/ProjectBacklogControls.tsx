import { useState, type ReactNode } from 'react'
import { ListTree, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHubProjectBacklogRequest } from '../../../../../shared/github/projects/project-backlog-contract'
import { ProjectBacklogPreview } from './ProjectBacklogPreview'
import { requestProjectBacklog, type useProjectBacklog } from './useProjectBacklog'

export function ProjectBacklogControls({
  projectId,
  reply,
  refresh
}: ReturnType<typeof useProjectBacklog> & { projectId: string | null }): ReactNode {
  const t = useTranslate()
  const [openPlanId, setOpenPlanId] = useState<string | null>(null)
  const [awaitingFull, setAwaitingFull] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const state = reply?.kind === 'state' ? reply.state : null
  const reviewingId = openPlanId ?? (awaitingFull ? state?.full?.id : null)
  const plan =
    state && reviewingId
      ? state.full?.id === reviewingId
        ? state.full
        : state.suggestions.find((entry) => entry.plan.id === reviewingId)?.plan
      : null
  const analyzing = state?.busy === 'full'
  const queued = !!state?.fullRequested
  const applying = state?.busy === 'apply'
  const organizerLabel = analyzing
    ? t('githubProject.backlog.analyzing', 'Analyzing project')
    : queued
      ? t('githubProject.backlog.queued', 'Analysis queued')
      : applying
        ? t('githubProject.backlog.applying', 'Applying selected changes')
        : t('githubProject.backlog.organizeAll', 'Organize all tasks')

  const send = async (request: GitHubProjectBacklogRequest): Promise<void> => {
    if (request.action === 'full') {
      setOpenPlanId(null)
      setAwaitingFull(true)
    } else if (request.action === 'apply' || request.action === 'dismiss') {
      setAwaitingFull(false)
      setOpenPlanId(request.planId)
    }
    setSending(true)
    setError(null)
    try {
      const result = await requestProjectBacklog(request)
      if (result.kind === 'unavailable') {
        setAwaitingFull(false)
        setError(
          result.message ??
            t(
              'githubProject.backlog.requestFailed',
              'The organizer could not complete this request.'
            )
        )
      }
      refresh()
    } finally {
      setSending(false)
    }
  }

  let availability: string | null = null
  if (!projectId || (reply?.kind === 'unavailable' && reply.reason === 'platform')) {
    availability = t(
      'githubProject.backlog.localOnly',
      'Organization is available for local GitHub.com projects on Linux and macOS.'
    )
  } else if (reply?.kind === 'unavailable') {
    availability =
      reply.reason === 'authentication'
        ? t('githubProject.backlog.signIn', 'Sign in to GitHub CLI to organize this project.')
        : (reply.message ??
          t(
            'githubProject.backlog.pluginRequired',
            'Install and enable the GitHub Project Hierarchy plugin.'
          ))
  } else if (!state?.connected) {
    availability =
      !reply || state?.busy === 'refresh' || state?.busy === 'connect'
        ? t('githubProject.backlog.checking', 'Checking organizer connection')
        : t(
            'githubProject.backlog.connectProject',
            'Connect this project in the GitHub Project Hierarchy plugin.'
          )
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={
          !state?.connected || sending || analyzing || queued || applying || state.full !== null
        }
        onClick={() => projectId && void send({ action: 'full', projectId })}
      >
        {analyzing || applying ? (
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
        ) : (
          <ListTree className="size-4" />
        )}
        {organizerLabel}
      </Button>
      {state?.full ? (
        <Button size="sm" onClick={() => state.full && setOpenPlanId(state.full.id)}>
          {t('githubProject.backlog.review', 'Review preview')}
        </Button>
      ) : null}
      {state?.suggestions.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              {t('githubProject.backlog.suggestionCount', 'Suggestions ({{count}})', {
                count: state.suggestions.length
              })}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-80">
            {state.suggestions.map(({ plan: suggestion, title }) => (
              <DropdownMenuItem key={suggestion.id} onSelect={() => setOpenPlanId(suggestion.id)}>
                <span className="truncate">{title}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {availability ? (
        <span role="status" className="text-xs text-muted-foreground">
          {availability}
        </span>
      ) : null}
      {state?.applyResult && !state.applyResult.failedId && !plan ? (
        <span role="status" className="text-xs text-muted-foreground">
          {state.applyResult.appliedIds.length
            ? t('githubProject.backlog.changesApplied', 'GitHub changes confirmed ({{count}})', {
                count: state.applyResult.appliedIds.length
              })
            : state.applyResult.groupsSaved
              ? t('githubProject.backlog.groupsSaved', 'Theme groups saved')
              : null}
        </span>
      ) : null}
      {error || (state?.error && !plan) ? (
        <span role="alert" className="text-xs text-destructive">
          {error ?? state?.error}
        </span>
      ) : null}
      <Dialog
        open={!!plan}
        onOpenChange={(open) => {
          if (!open) {
            setAwaitingFull(false)
            setOpenPlanId(null)
          }
        }}
      >
        {projectId && plan && state ? (
          <ProjectBacklogPreview
            key={plan.id}
            projectId={projectId}
            plan={plan}
            state={error ? { ...state, error } : state}
            sending={sending}
            send={(request) => void send(request)}
          />
        ) : null}
      </Dialog>
    </>
  )
}
