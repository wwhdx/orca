import { readProject } from './github.mjs'
import { createOrganizer } from './organizer.mjs'
import { planProject } from './planner.mjs'

/** @type {import('orca/worker').Activate} */
export default async function activate(orca) {
  const organizer = await createOrganizer({
    storage: orca.storage,
    readProject,
    planProject,
    changed: updateView
  })

  function updateView() {
    const view = organizer.view()
    const ready = view.jobs.filter((job) => job.status === 'ready').length + Number(!!view.full)
    const failed = view.jobs.some((job) => job.status === 'failed') || !!view.monitorError
    orca.panels.post('hierarchy.changed', {})
    orca.panels.post('hierarchy.backlogChanged', organizer.backlogChange())
    void orca.host
      .call('statusBar.update', {
        id: 'hierarchy',
        text: ready ? `任务树 · ${ready}` : '任务树',
        tone: failed ? 'warning' : ready ? 'accent' : 'neutral',
        tooltip: ready ? `${ready} 份任务归属建议待查看` : 'GitHub 项目任务树'
      })
      .catch((error) => console.warn('无法更新任务树状态栏', error.message))
  }

  orca.panels.handle('hierarchy.view', organizer.view)
  orca.panels.handle('hierarchy.connect', organizer.connect)
  orca.panels.handle('hierarchy.refresh', organizer.checkNow)
  orca.panels.handle('hierarchy.full', organizer.full)
  orca.panels.handle('hierarchy.analyze', organizer.analyze)
  orca.panels.handle('hierarchy.apply', organizer.apply)
  orca.panels.handle('hierarchy.dismiss', organizer.dismiss)
  orca.panels.handle('hierarchy.backlog.v1', organizer.backlog)

  updateView()
  organizer.checkNow()
  setInterval(organizer.checkNow, 60_000)
}
