import { homedir } from 'node:os'
import { runTool } from './process.mjs'

const PROJECT_QUERY = `
query ProjectTasks($owner: String!, $number: Int!, $isOrg: Boolean!, $after: String) {
  viewer { id }
  user(login: $owner) @skip(if: $isOrg) { projectV2(number: $number) { ...TaskPage } }
  organization(login: $owner) @include(if: $isOrg) { projectV2(number: $number) { ...TaskPage } }
}
fragment TaskPage on ProjectV2 {
  id title url
  items(first: 50, after: $after) {
    pageInfo { endCursor hasNextPage }
    nodes {
      isArchived
      fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
      content {
        __typename
        ... on DraftIssue { id title body updatedAt }
        ... on Issue {
          id number title body state updatedAt url
          repository { nameWithOwner }
          parent { id number title repository { nameWithOwner } }
        }
      }
    }
  }
}`

const READ_PARENT = `query Parent($id: ID!) {
  node(id: $id) { ... on Issue { id parent { id } } }
}`

const ADD_CHILD = `mutation Attach($parent: ID!, $child: ID!) {
  addSubIssue(input: { issueId: $parent, subIssueId: $child, replaceParent: false }) {
    subIssue { id parent { id } }
  }
}`

const REMOVE_CHILD = `mutation Detach($parent: ID!, $child: ID!) {
  removeSubIssue(input: { issueId: $parent, subIssueId: $child }) { subIssue { id parent { id } } }
}`

export function parseProjectUrl(value) {
  let url
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('请输入 GitHub 用户或组织的 Project 链接。')
  }
  const match = url.pathname.match(/^\/(users|orgs)\/([a-z\d][a-z\d-]*)\/projects\/(\d+)(?:\/|$)/i)
  const number = Number(match?.[3])
  if (
    url.origin !== 'https://github.com' ||
    url.username ||
    url.password ||
    !match ||
    !Number.isInteger(number) ||
    number < 1 ||
    number > 2147483647
  ) {
    throw new Error('请输入 github.com 上的用户或组织 Project 链接。')
  }
  const type = match[1].toLowerCase()
  const owner = match[2].toLowerCase()
  return {
    owner,
    number,
    isOrg: type === 'orgs',
    url: `https://github.com/${type}/${owner}/projects/${number}`
  }
}

async function graphql(query, variables, credential) {
  const result = await runTool(
    'gh',
    ['api', '--hostname', 'github.com', 'graphql', '--input', '-'],
    {
      cwd: homedir(),
      input: JSON.stringify({ query, variables }),
      timeout: 30_000,
      credential
    }
  )
  const response = JSON.parse(result)
  if (response.errors?.length) {
    throw new Error(response.errors[0].message)
  }
  return response.data
}

export function formatIssue(issue) {
  return `${issue.repository}#${issue.number}`
}

function projectTask(item) {
  const content = item?.content
  if (item?.isArchived || !['Issue', 'DraftIssue'].includes(content?.__typename)) {
    return null
  }
  const draft = content.__typename === 'DraftIssue'
  const parent = content.parent
  return {
    id: content.id,
    title: content.title,
    body: content.body ?? '',
    updatedAt: content.updatedAt,
    kind: draft ? 'draft' : 'issue',
    url: content.url ?? null,
    ref: draft
      ? '草稿'
      : formatIssue({
          number: content.number,
          repository: content.repository.nameWithOwner
        }),
    status:
      item.fieldValueByName?.name ?? (draft ? null : content.state === 'OPEN' ? 'Open' : 'Closed'),
    parentId: parent?.id ?? null,
    parentTitle: parent?.title ?? null
  }
}

export async function readProject(value, expectedViewerId) {
  const { owner, number, isOrg } = parseProjectUrl(value)
  const credential = (
    await runTool('gh', ['auth', 'token', '--hostname', 'github.com'], {
      cwd: homedir(),
      timeout: 10_000
    })
  ).trim()
  if (!credential) {
    throw new Error('请先登录本机的 GitHub CLI。')
  }
  const query = (document, variables) => graphql(document, variables, credential)
  const tasks = new Map()
  let project
  let viewerId
  let after = null
  do {
    const data = await query(PROJECT_QUERY, { owner, number, isOrg, after })
    const pageProject = (isOrg ? data.organization : data.user)?.projectV2
    if (!pageProject) {
      throw new Error('找不到目标 Project，或当前 gh 账号没有读取权限。')
    }
    if (!data.viewer?.id || (expectedViewerId && data.viewer.id !== expectedViewerId)) {
      throw new Error('GitHub 登录身份已变化，请重新连接 Project。')
    }
    if (project && (pageProject.id !== project.id || data.viewer.id !== viewerId)) {
      throw new Error('读取期间 Project 或 GitHub 登录身份已变化。')
    }
    project = pageProject
    viewerId = data.viewer.id
    for (const item of project.items.nodes) {
      const task = projectTask(item)
      if (task) {
        tasks.set(task.id, task)
      }
    }
    const next = project.items.pageInfo.hasNextPage ? project.items.pageInfo.endCursor : null
    if (project.items.pageInfo.hasNextPage && (!next || next === after)) {
      throw new Error('GitHub 未返回下一页任务的位置。')
    }
    after = next
  } while (after)

  return {
    id: project.id,
    title: project.title,
    url: project.url,
    viewerId,
    tasks: [...tasks.values()],
    applyParent: (move, onDetaching) => applyParent(query, move, onDetaching)
  }
}

async function applyParent(query, move, onDetaching) {
  const { issueId: child, fromParentId, parentId } = move
  const { node } = await query(READ_PARENT, { id: child })
  if (!node?.id) {
    throw new Error('要调整的 Issue 已不可访问。')
  }
  const before = node.parent?.id ?? null
  if (before === parentId) {
    return
  }
  if (before !== fromParentId) {
    throw new Error('Issue 的父任务刚刚发生变化，请重新生成预览。')
  }

  if (before !== null) {
    if (parentId !== null) {
      await onDetaching()
    }
    const removed = (await query(REMOVE_CHILD, { parent: before, child })).removeSubIssue
    verifyParent(removed, child, null)
  }
  if (parentId !== null) {
    const added = (await query(ADD_CHILD, { parent: parentId, child })).addSubIssue
    verifyParent(added, child, parentId)
  }
}

function verifyParent(result, child, parentId) {
  if (result?.subIssue?.id !== child || (result.subIssue.parent?.id ?? null) !== parentId) {
    throw new Error('GitHub 未确认新的父任务，重试时会先读取实际关系。')
  }
}
