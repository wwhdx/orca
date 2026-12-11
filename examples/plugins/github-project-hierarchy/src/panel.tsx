import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Link,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { Plan, View } from './protocol'
import { collapsed, Hierarchy, previewGroups, selection, taskName, taskTree } from './tree'

type Review = { id: string; moveIds: string[]; groupTitles: string[] }

const state = atom<View | null>(null)
const requestError = atom<string | null>(null)
const projectUrl = atom('')
const editing = atom(false)
const review = atom<Review | null>(null)
const awaitingFull = atom<string | null>(null)
let viewSequence = 0

const activity = {
  connect: '正在连接 Project',
  refresh: '正在检查新任务',
  auto: 'Codex 正在分析单个任务',
  full: 'Codex 正在整理全部任务',
  queue: '正在加入分析队列',
  apply: '正在保存所选调整',
  dismiss: '正在关闭建议'
}

async function loadView(): Promise<void> {
  const sequence = ++viewSequence
  try {
    const view = await plugin.request('hierarchy.view', {})
    if (sequence !== viewSequence) {
      return
    }
    const previous = read(state)
    if (view.projectUrl !== previous?.projectUrl) {
      set(projectUrl, view.projectUrl ?? '')
      set(editing, false)
      set(selection, null)
      set(review, null)
      set(collapsed, [])
      set(awaitingFull, null)
    } else if (previous?.busy === 'connect' && !view.busy && !view.error) {
      set(editing, false)
    }
    const beforeFull = read(awaitingFull)
    if (beforeFull !== null && view.full && beforeFull !== view.full.id) {
      choose(view.full)
      set(awaitingFull, null)
    } else if (view.error && !view.busy && !view.fullRequested) {
      set(awaitingFull, null)
    }
    set(state, view)
  } catch (error) {
    if (sequence === viewSequence) {
      set(requestError, String(error))
    }
  }
}

async function send(operation: () => Promise<unknown>): Promise<void> {
  set(requestError, null)
  try {
    await operation()
    await loadView()
  } catch (error) {
    set(requestError, String(error))
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('hierarchy.changed', () => void loadView()))
  void loadView()
}

function choose(plan: Plan): void {
  set(review, {
    id: plan.id,
    moveIds: plan.moves.map((move) => move.issueId),
    groupTitles: plan.groups.map(({ title }) => title)
  })
}

function Connection({ view }: { view: View }) {
  const connect = () => send(() => plugin.request('hierarchy.connect', { url: read(projectUrl) }))
  return (
    <Stack gap="sm">
      <Input
        label="GitHub Project 链接"
        placeholder="https://github.com/users/…/projects/1"
        value={read(projectUrl)}
        onChange={(value) => set(projectUrl, value)}
        onSubmit={!view.busy && read(projectUrl).trim() ? () => void connect() : undefined}
        disabled={!!view.busy}
      />
      <Row gap="xs">
        <Button
          icon="link"
          size="sm"
          onPress={connect}
          disabled={!!view.busy || !read(projectUrl).trim()}
        >
          连接 Project
        </Button>
        {view.projectUrl ? (
          <Button size="sm" variant="ghost" onPress={() => set(editing, false)}>
            取消
          </Button>
        ) : null}
      </Row>
      <Text muted size="xs">
        使用本机 gh 账号读取任务，Codex 会分析标题、描述和已有归属。
      </Text>
      {view.checkedAt ? null : (
        <Text muted size="xs">
          首次连接记录已有任务，之后自动检查新入项。
        </Text>
      )}
    </Stack>
  )
}

function ReviewPanel({ view, plan, checked }: { view: View; plan: Plan; checked: Review }) {
  const disabled = !!view.busy || view.fullRequested
  const confirmedIds = view.applyResult?.planId === plan.id ? view.applyResult.appliedIds : []
  const selectedMoves = plan.moves.filter(({ issueId }) => checked.moveIds.includes(issueId))
  const pendingCount = selectedMoves.filter(({ issueId }) => !confirmedIds.includes(issueId)).length
  const selectedGroups = plan.groups.filter(({ title }) => checked.groupTitles.includes(title))
  const groups = previewGroups(view.groups, selectedGroups)
  const result = taskTree(view.tasks, groups, selectedMoves)
  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Heading level={2}>{plan.anchorId ? '任务归属建议' : '全项目整理预览'}</Heading>
        <IconButton
          icon="close"
          label="返回当前任务树"
          variant="ghost"
          onPress={() => set(review, null)}
        />
      </Row>
      {plan.anchorId ? <Text weight="medium">{taskName(view.tasks, plan.anchorId)}</Text> : null}
      {plan.summary ? <Text size="sm">{plan.summary}</Text> : null}
      {result.valid ? (
        <Hierarchy result={result} preview />
      ) : (
        <Callout tone="warning">所选调整形成父子循环，请检查相关选项。</Callout>
      )}
      {plan.moves.map((move) => (
        <Card key={move.issueId}>
          <Stack gap="xs">
            <Checkbox
              label={taskName(view.tasks, move.issueId).slice(0, 220)}
              checked={
                checked.moveIds.includes(move.issueId) || confirmedIds.includes(move.issueId)
              }
              disabled={disabled || confirmedIds.includes(move.issueId)}
              onChange={(enabled) =>
                set(review, {
                  ...checked,
                  moveIds: enabled
                    ? [...checked.moveIds, move.issueId]
                    : checked.moveIds.filter((id) => id !== move.issueId)
                })
              }
            />
            <Text muted size="xs">
              {taskName(view.tasks, move.fromParentId)} → {taskName(view.tasks, move.parentId)}
            </Text>
            <Text size="xs">{move.reason}</Text>
            {confirmedIds.includes(move.issueId) ? (
              <Text size="xs" muted>
                已在 GitHub 确认
              </Text>
            ) : null}
          </Stack>
        </Card>
      ))}
      {plan.groups.map(({ title }) => (
        <Checkbox
          key={title}
          label={`在 Orca 保存主题分组「${title}」`}
          checked={checked.groupTitles.includes(title)}
          disabled={disabled}
          onChange={(enabled) =>
            set(review, {
              ...checked,
              groupTitles: enabled
                ? [...checked.groupTitles, title]
                : checked.groupTitles.filter((value) => value !== title)
            })
          }
        />
      ))}
      <Row gap="xs" wrap>
        <Button
          icon="check"
          size="sm"
          disabled={disabled || !result.valid || (pendingCount === 0 && !selectedGroups.length)}
          onPress={() => send(() => plugin.request('hierarchy.apply', checked))}
        >
          {pendingCount ? `确认更新 GitHub 关系（${pendingCount}）` : '确认保存分组'}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onPress={() => send(() => plugin.request('hierarchy.dismiss', { id: plan.id }))}
        >
          {plan.moves.length || plan.groups.length ? '忽略建议' : '已读'}
        </Button>
      </Row>
    </Stack>
  )
}

function Inbox({ view }: { view: View }) {
  const full = view.full
  const reviewed = view.jobs.filter((job) => job.status !== 'queued')
  const pending = view.jobs.length - reviewed.length
  if (!full && !pending && !reviewed.length) {
    return null
  }
  return (
    <Stack gap="xs">
      <Heading level={2}>归属建议</Heading>
      {full ? (
        <Button size="sm" icon="layers" variant="outline" onPress={() => choose(full)}>
          查看全项目整理
        </Button>
      ) : null}
      {pending > 0 ? (
        <Text muted size="xs">
          {pending} 个任务等待或正在分析
        </Text>
      ) : null}
      {reviewed.map((job) => (
        <Card key={job.anchorId}>
          <Stack gap="xs">
            <Text size="sm" weight="medium">
              {taskName(view.tasks, job.anchorId)}
            </Text>
            {job.status === 'ready' ? (
              <Button size="sm" variant="ghost" onPress={() => choose(job.plan)}>
                查看建议
              </Button>
            ) : (
              <>
                <Text size="xs" tone="warning">
                  {job.error}
                </Text>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!view.busy}
                  onPress={() =>
                    send(() => plugin.request('hierarchy.analyze', { anchorId: job.anchorId }))
                  }
                >
                  重试分析
                </Button>
              </>
            )}
          </Stack>
        </Card>
      ))}
    </Stack>
  )
}

export default function Panel() {
  const view = read(state)
  const problem = read(requestError) ?? view?.error ?? view?.monitorError
  if (!view) {
    return problem ? (
      <Callout tone="danger" title="任务树加载失败">
        {problem}
      </Callout>
    ) : (
      <Spinner label="正在加载任务树" />
    )
  }

  const checked = read(review)
  const activePlan = [
    view.full,
    ...view.jobs.map((job) => (job.status === 'ready' ? job.plan : null))
  ].find((plan) => plan && plan.id === checked?.id)
  const selectedTask = view.tasks.find((task) => task.id === read(selection))
  const selectedJob = view.jobs.find((job) => job.anchorId === selectedTask?.id)
  const result = taskTree(view.tasks, view.groups)
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Row justify="between" align="center">
          <Heading level={1}>项目任务树</Heading>
          {view.projectUrl ? (
            <IconButton
              icon="settings"
              label="切换 GitHub Project"
              variant="ghost"
              onPress={() => set(editing, !read(editing))}
            />
          ) : null}
        </Row>
        {view.projectUrl ? (
          <Row gap="xs" wrap align="center">
            <Link href={view.projectUrl}>{view.projectTitle ?? '打开 GitHub Project'}</Link>
            <Badge>{`${view.tasks.length} 个任务`}</Badge>
          </Row>
        ) : null}
      </Stack>
      {problem ? <Callout tone="warning">{problem}</Callout> : null}
      {view.busy ? <Spinner label={activity[view.busy]} /> : null}
      {!view.projectUrl || read(editing) ? <Connection view={view} /> : null}
      {view.projectUrl && !read(editing) ? (
        <Stack gap="sm">
          <Row gap="xs" align="center" wrap>
            <Button
              icon="layers"
              size="sm"
              disabled={view.busy === 'full' || view.busy === 'apply' || view.fullRequested}
              onPress={() => {
                set(awaitingFull, view.full?.id ?? '')
                return send(() => plugin.request('hierarchy.full', {}))
              }}
            >
              整理全部任务
            </Button>
            <IconButton
              icon="refresh"
              label="立即检查新任务"
              variant="ghost"
              onPress={() => send(() => plugin.request('hierarchy.refresh', {}))}
            />
            {view.checkedAt ? <RelativeTime at={view.checkedAt} muted /> : null}
          </Row>
          {view.fullRequested ? (
            <Text muted size="xs">
              全项目整理已排队
            </Text>
          ) : null}
          {activePlan && checked ? (
            <ReviewPanel view={view} plan={activePlan} checked={checked} />
          ) : (
            <>
              <Inbox view={view} />
              {view.tasks.length ? (
                <Hierarchy result={result} preview={false} />
              ) : (
                <EmptyState icon="layers" title={view.checkedAt ? '暂无任务' : '等待同步任务'} />
              )}
              {selectedTask ? (
                <Card title={selectedTask.title.slice(0, 200)}>
                  <Stack gap="xs">
                    <Text size="xs">{selectedTask.ref}</Text>
                    {selectedTask.parentId &&
                    !view.tasks.some((task) => task.id === selectedTask.parentId) ? (
                      <Text muted size="xs">
                        项目外父任务 · {selectedTask.parentTitle}
                      </Text>
                    ) : null}
                    <Row gap="xs" align="center" wrap>
                      {selectedTask.url ? <Link href={selectedTask.url}>查看 Issue</Link> : null}
                      {!selectedJob ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="lightbulb"
                          disabled={!!view.busy}
                          onPress={() =>
                            send(() =>
                              plugin.request('hierarchy.analyze', {
                                anchorId: selectedTask.id
                              })
                            )
                          }
                        >
                          分析此任务
                        </Button>
                      ) : null}
                    </Row>
                  </Stack>
                </Card>
              ) : null}
            </>
          )}
        </Stack>
      ) : null}
    </Stack>
  )
}
