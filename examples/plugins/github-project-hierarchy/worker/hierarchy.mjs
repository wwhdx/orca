import { randomUUID } from 'node:crypto'

function isRoot(tasks, id, parentId) {
  return tasks.has(id) && !tasks.has(parentId)
}

function validateParents(parents) {
  const depths = new Map()
  for (const id of parents.keys()) {
    let node = id
    const path = new Set()
    while (parents.has(node) && !depths.has(node)) {
      if (path.has(node)) {
        throw new Error('这些调整会形成父子循环。')
      }
      path.add(node)
      node = parents.get(node)
    }
    let depth = depths.get(node) ?? -1
    for (const child of [...path].toReversed()) {
      if (++depth > 8) {
        throw new Error('这些调整会超过 GitHub 的八层子议题限制。')
      }
      depths.set(child, depth)
    }
  }
  return depths
}

export function prepareMoves(tasks, moves) {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const parents = new Map(tasks.map((task) => [task.id, task.parentId]))
  const changed = new Set()
  const pending = []

  for (const move of moves) {
    const { issueId, fromParentId, parentId } = move
    const issue = byId.get(issueId)
    const parent = byId.get(parentId)
    if (
      issue?.kind !== 'issue' ||
      changed.has(issueId) ||
      (parentId !== null && parent?.kind !== 'issue')
    ) {
      throw new Error('调整涉及重复任务、草稿或已离开 Project 的 Issue。')
    }
    if (fromParentId !== null && !byId.has(fromParentId)) {
      throw new Error('调整涉及 Project 之外的原父任务。')
    }
    changed.add(issueId)
    if (issue.parentId === parentId) {
      continue
    }
    if (issue.parentId !== fromParentId) {
      throw new Error(`${issue.ref} 的父任务已改变，请使用最新任务树重新生成预览。`)
    }
    pending.push(move)
    parents.set(issueId, parentId)
  }

  const depth = validateParents(parents)
  // Moving the future ancestors first breaks old ancestor chains before later moves use them.
  pending.sort((left, right) => depth.get(left.issueId) - depth.get(right.issueId))
  return { parents, pending }
}

function rootOf(parents, id) {
  let root = id
  for (let parent = parents.get(root); parents.has(parent); parent = parents.get(root)) {
    root = parent
  }
  return root
}

export function makePlan(tasks, reply, anchorId = null) {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  if (
    typeof reply?.summary !== 'string' ||
    !Array.isArray(reply.moves) ||
    !Array.isArray(reply.groups)
  ) {
    throw new Error('Codex 没有返回可用的归属方案。')
  }
  const moves = reply.moves.map((move) => {
    const issue = byId.get(move?.issueId)
    if (
      !issue ||
      (move.parentId !== null && typeof move.parentId !== 'string') ||
      typeof move.reason !== 'string' ||
      !move.reason.trim() ||
      (anchorId !== null && move.issueId !== anchorId && move.parentId !== anchorId)
    ) {
      throw new Error('Codex 建议了无效或超出本次范围的父子关系。')
    }
    return {
      issueId: issue.id,
      fromParentId: issue.parentId,
      parentId: move.parentId,
      reason: move.reason.trim().slice(0, 360)
    }
  })
  const { parents, pending } = prepareMoves(tasks, moves)
  const grouped = new Set()
  const titles = new Set()
  const anchorRoot = anchorId === null ? null : rootOf(parents, anchorId)
  const groups = reply.groups.map((group) => {
    const title = typeof group?.title === 'string' ? group.title.trim().slice(0, 80) : ''
    if (
      !title ||
      titles.has(title) ||
      !Array.isArray(group.rootIds) ||
      group.rootIds.length < 2 ||
      (anchorRoot !== null && !group.rootIds.includes(anchorRoot))
    ) {
      throw new Error('Codex 建议了无效或超出本次范围的主题分组。')
    }
    titles.add(title)
    for (const id of group.rootIds) {
      if (!isRoot(byId, id, parents.get(id)) || grouped.has(id)) {
        throw new Error('主题分组必须使用整理后的根任务，每个根任务只能出现一次。')
      }
      grouped.add(id)
    }
    return { title, rootIds: group.rootIds }
  })

  return {
    id: randomUUID(),
    anchorId,
    summary: reply.summary.trim().slice(0, 800),
    groups,
    moves: pending
  }
}

export function mergeGroups(existing, proposed, parents) {
  const moved = new Set(proposed.flatMap((group) => group.rootIds))
  const byTitle = new Map()
  for (const { title, rootIds } of existing) {
    byTitle.set(
      title,
      rootIds.filter((id) => !moved.has(id))
    )
  }
  for (const { title, rootIds } of proposed) {
    byTitle.set(title, [...(byTitle.get(title) ?? []), ...rootIds])
  }
  return [...byTitle]
    .map(([title, ids]) => ({
      title,
      rootIds: ids.filter((id) => isRoot(parents, id, parents.get(id)))
    }))
    .filter((group) => group.rootIds.length > 0)
}
