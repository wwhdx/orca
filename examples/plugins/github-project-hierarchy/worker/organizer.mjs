import { randomUUID } from 'node:crypto'
import { mergeGroups, prepareMoves } from './hierarchy.mjs'
import { parseProjectUrl } from './github.mjs'

const selectionKey = 'active-project'
const projectKey = ({ id, viewerId }) => `project-${id}-${viewerId}`
const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 500)
const emptyProject = () => ({ seen: null, jobs: [], groups: [], full: null })
const previewPageSize = 100

function trackMembership(data, tasks) {
  const known = new Set(data.seen ?? [])
  const active = new Set(tasks.map((task) => task.id))
  const added = tasks.filter((task) => !known.has(task.id)).map((task) => task.id)
  const jobs = data.jobs.filter((job) => active.has(job.anchorId))
  if (data.seen !== null && added.length === 0 && jobs.length === data.jobs.length) {
    return data
  }
  if (data.seen !== null) {
    jobs.push(...added.map((anchorId) => ({ anchorId, status: 'queued' })))
  }
  return { ...data, seen: [...active], jobs }
}

export async function createOrganizer({ storage, readProject, planProject, changed }) {
  let project = await storage.get(selectionKey)
  let data = project?.viewerId ? ((await storage.get(projectKey(project))) ?? emptyProject()) : null
  let snapshot = null
  let checkedAt = null
  let busy = null
  let error = null
  let monitorError = null
  let refreshRequested = false
  let fullRequested = null
  let applyingPlanId = null
  let mutation = data?.mutation ?? null

  function displayTask({ id, ref, title, status, kind, url, parentId, parentTitle }) {
    return { id, ref, title, status, kind, url, parentId, parentTitle }
  }

  function view() {
    const visible = snapshot ? data : null
    return {
      projectUrl: project?.url ?? null,
      projectTitle: snapshot?.title ?? null,
      checkedAt,
      busy,
      fullRequested: !!fullRequested,
      error,
      monitorError,
      tasks: snapshot?.tasks.map(displayTask) ?? [],
      jobs: visible?.jobs ?? [],
      full: visible?.full ?? null,
      groups: visible?.groups ?? [],
      applyResult: visible?.applyResult ?? null
    }
  }

  async function save(next) {
    await storage.set(projectKey(project), next)
    data = next
  }

  async function bindProject(next, url) {
    const selection = { id: next.id, url, viewerId: next.viewerId }
    let cache = await storage.get(projectKey(selection))
    if (!cache && project?.id === next.id && !project.viewerId) {
      const legacy = await storage.get(`project-${next.id}`)
      const accessible = new Set(next.tasks.map(({ id }) => id))
      cache = {
        ...emptyProject(),
        groups: (legacy?.groups ?? []).filter(({ rootIds }) =>
          rootIds.every((id) => accessible.has(id))
        )
      }
    }
    const updated = trackMembership(cache ?? emptyProject(), next.tasks)
    await storage.set(projectKey(selection), updated)
    await storage.set(selectionKey, selection)
    project = selection
    data = updated
    mutation = data.mutation ?? null
  }

  async function refresh() {
    const next = await readProject(project.url, project.viewerId)
    if (next.id !== project.id) {
      throw new Error('此链接已指向另一个 Project，请重新连接。')
    }
    if (!project.viewerId) {
      await bindProject(next, project.url)
    } else {
      const updated = trackMembership(data, next.tasks)
      if (updated !== data) {
        await save(updated)
      }
    }
    snapshot = { ...next, revision: randomUUID() }
    checkedAt = Date.now()
    monitorError = null
  }

  function start(
    kind,
    operation,
    failed = (problem) => {
      error = problem
    }
  ) {
    if (busy) {
      throw new Error('请等待当前操作完成。')
    }
    busy = kind
    if (kind !== 'refresh' && kind !== 'auto') {
      error = null
    }
    changed()
    void Promise.resolve()
      .then(operation)
      .then(
        () => {
          busy = null
          changed()
          setImmediate(pump)
        },
        (problem) => {
          failed(message(problem))
          busy = null
          changed()
          if (fullRequested || refreshRequested) {
            setImmediate(pump)
          }
        }
      )
    return { accepted: true }
  }

  function pump() {
    if (busy || !project) {
      return
    }
    if (fullRequested) {
      const requestedProject = fullRequested
      fullRequested = null
      refreshRequested = false
      start('full', async () => {
        if (requestedProject !== project) {
          throw new Error('Project 已切换，请从当前 Project 重新开始整理。')
        }
        await refresh()
        if (snapshot.tasks.length === 0) {
          throw new Error('这个 Project 目前没有可分析的任务。')
        }
        await save({ ...data, full: await planProject(snapshot.tasks) })
      })
      return
    }
    if (refreshRequested) {
      refreshRequested = false
      start('refresh', refresh, (problem) => {
        snapshot = null
        monitorError = problem
      })
      return
    }
    const job = data?.jobs.find((candidate) => candidate.status === 'queued')
    if (!job || !snapshot) {
      return
    }
    start('auto', async () => {
      const { anchorId } = job
      let updated
      try {
        updated = { anchorId, status: 'ready', plan: await planProject(snapshot.tasks, anchorId) }
      } catch (problem) {
        updated = { anchorId, status: 'failed', error: message(problem) }
      }
      await save({
        ...data,
        jobs: data.jobs.map((candidate) => (candidate === job ? updated : candidate))
      })
    })
  }

  function checkNow() {
    if (project) {
      refreshRequested = true
      pump()
    }
    return { accepted: true }
  }

  function connect({ url }) {
    const target = parseProjectUrl(url)
    return start('connect', async () => {
      const next = await readProject(target.url)
      await bindProject(next, target.url)
      snapshot = { ...next, revision: randomUUID() }
      checkedAt = Date.now()
      monitorError = null
    })
  }

  function full() {
    if (!project) {
      throw new Error('请先连接一个 GitHub Project。')
    }
    if (busy === 'connect') {
      throw new Error('请等待 Project 完成连接。')
    }
    if (busy !== 'full' && !fullRequested) {
      fullRequested = project
      changed()
      pump()
    }
    return { accepted: true }
  }

  function analyze({ anchorId }) {
    if (!snapshot?.tasks.some((task) => task.id === anchorId)) {
      throw new Error('该任务已不在当前 Project。')
    }
    if (data.jobs.some((job) => job.anchorId === anchorId && job.status !== 'failed')) {
      return { accepted: true }
    }
    return start('queue', async () => {
      const jobs = data.jobs.filter((job) => job.anchorId !== anchorId)
      await save({ ...data, jobs: [...jobs, { anchorId, status: 'queued' }] })
    })
  }

  function getPlan(id) {
    const plan =
      data?.full?.id === id ? data.full : data?.jobs.find((job) => job.plan?.id === id)?.plan
    if (!plan) {
      throw new Error('此预览已更新，请打开最新建议。')
    }
    return plan
  }

  function closePlan(plan, extra = {}) {
    const { [plan.id]: _done, ...detaching } = data.detaching ?? {}
    const next =
      plan.anchorId === null
        ? { ...data, full: null }
        : { ...data, jobs: data.jobs.filter((job) => job.anchorId !== plan.anchorId) }
    return save({ ...next, detaching, ...extra })
  }

  function apply({ id, moveIds, groupTitles }) {
    if (applyingPlanId === id || (data?.applyResult?.planId === id && !data.applyResult.failedId)) {
      return { accepted: true }
    }
    const plan = getPlan(id)
    if (!Array.isArray(moveIds) || !Array.isArray(groupTitles)) {
      throw new Error('请选择要应用的调整。')
    }
    const moves = plan.moves.filter(({ issueId }) => moveIds.includes(issueId))
    const selectedGroups = plan.groups.filter(({ title }) => groupTitles.includes(title))
    if (
      moves.length !== moveIds.length ||
      selectedGroups.length !== groupTitles.length ||
      (moves.length === 0 && selectedGroups.length === 0)
    ) {
      throw new Error('请选择当前预览中要应用的调整。')
    }

    return start('apply', async () => {
      applyingPlanId = id
      try {
        await applySelection(plan, moves, selectedGroups)
      } finally {
        applyingPlanId = null
      }
    })
  }

  async function applySelection(plan, moves, selectedGroups) {
    await refresh()
    getPlan(plan.id)
    const before = new Map(snapshot.tasks.map(({ id, parentId }) => [id, parentId]))
    const detaching = new Set(data.detaching?.[plan.id] ?? [])
    const resumableMoves = moves.map((move) =>
      detaching.has(move.issueId) && before.get(move.issueId) === null
        ? { ...move, fromParentId: null }
        : move
    )
    const { parents, pending } = prepareMoves(snapshot.tasks, resumableMoves)
    const invalidGroup = selectedGroups.find(({ rootIds }) =>
      rootIds.some((root) => !parents.has(root) || parents.has(parents.get(root)))
    )
    if (invalidGroup) {
      throw new Error(`主题分组「${invalidGroup.title}」需要所选调整后的根任务。`)
    }
    const groups = mergeGroups(data.groups, selectedGroups, parents)
    const appliedIds = new Set(
      moves.filter((move) => before.get(move.issueId) === move.parentId).map((move) => move.issueId)
    )
    const attemptedIds = []
    let failedId = null
    let problem = null
    for (const move of pending) {
      attemptedIds.push(move.issueId)
      try {
        await snapshot.applyParent(move, async () => {
          detaching.add(move.issueId)
          await save({ ...data, detaching: { ...data.detaching, [plan.id]: [...detaching] } })
        })
        appliedIds.add(move.issueId)
      } catch (error) {
        failedId = move.issueId
        problem = error
        break
      }
    }
    if (attemptedIds.length > 0) {
      mutation = { id: randomUUID(), issueIds: attemptedIds }
      try {
        await refresh()
      } catch (error) {
        snapshot = null
        monitorError = message(error)
        refreshRequested = true
      }
    }
    const applyResult = {
      planId: plan.id,
      appliedIds: [...appliedIds],
      failedId,
      pendingIds: moves.filter((move) => !appliedIds.has(move.issueId)).map((move) => move.issueId),
      groupsSaved: !problem && selectedGroups.length > 0
    }
    if (problem) {
      await save({ ...data, mutation, applyResult })
      throw new Error(`本次已确认 ${appliedIds.size} 条 GitHub 关系。${message(problem)}`)
    }
    await closePlan(plan, { groups, mutation, applyResult })
  }

  function dismiss({ id }) {
    const plan = getPlan(id)
    return start('dismiss', () => closePlan(plan))
  }

  function backlog({
    action,
    projectId,
    viewerId,
    planId,
    offset,
    revision,
    moveIds,
    groupTitles
  }) {
    const matched = project?.id === projectId && project.viewerId === viewerId
    const connected = matched && !!snapshot
    if (action === 'state') {
      const byId = new Map(connected ? snapshot.tasks.map((task) => [task.id, task]) : [])
      return {
        kind: 'state',
        state: {
          connected,
          busy: matched || project?.id === projectId ? busy : null,
          fullRequested: connected && !!fullRequested,
          error: matched ? (error ?? monitorError) : null,
          groups: connected ? data.groups : [],
          full: connected ? data.full : null,
          suggestions: connected
            ? data.jobs
                .filter((job) => job.status === 'ready')
                .map(({ plan, anchorId }) => ({
                  plan,
                  title: byId.get(anchorId)?.title ?? anchorId
                }))
            : [],
          taskCount: connected ? snapshot.tasks.length : 0,
          mutation: matched ? mutation : null,
          applyResult: matched ? (data.applyResult ?? null) : null
        }
      }
    }
    if (!connected) {
      throw new Error('请用相同 GitHub 账号在任务树插件中连接此 Project。')
    }
    if (action === 'tasks') {
      getPlan(planId)
      if (revision !== undefined && revision !== snapshot.revision) {
        throw new Error('任务列表已刷新，请重新加载预览。')
      }
      const next = offset + previewPageSize
      return {
        kind: 'tasks',
        revision: snapshot.revision,
        tasks: snapshot.tasks.slice(offset, next).map(displayTask),
        nextOffset: next < snapshot.tasks.length ? next : null
      }
    }
    if (action === 'full') {
      full()
    } else if (action === 'apply') {
      apply({ id: planId, moveIds, groupTitles })
    } else if (action === 'dismiss') {
      dismiss({ id: planId })
    } else {
      throw new Error('无法识别的任务树操作。')
    }
    return { kind: 'accepted' }
  }

  function backlogChange() {
    return { projectId: project?.id ?? null, mutation }
  }

  return { view, connect, checkNow, full, analyze, apply, dismiss, backlog, backlogChange }
}
