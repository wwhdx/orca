import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  makePlan,
  prepareMoves
} from '../../examples/plugins/github-project-hierarchy/worker/hierarchy.mjs'

const existing = [
  { id: 'release', kind: 'issue', parentId: null, ref: 'repo#1' },
  { id: 'steps', kind: 'issue', parentId: 'release', ref: 'repo#2' },
  { id: 'verification', kind: 'issue', parentId: null, ref: 'repo#3' }
]

test('orders ancestor changes first and skips an applied change when retried', () => {
  const moves = [
    { issueId: 'release', fromParentId: null, parentId: 'steps' },
    { issueId: 'steps', fromParentId: 'release', parentId: null }
  ]
  assert.deepEqual(prepareMoves(existing, moves).pending, [moves[1], moves[0]])
  const partial = existing.map((task) => (task.id === 'steps' ? { ...task, parentId: null } : task))
  assert.deepEqual(prepareMoves(partial, moves).pending, [moves[0]])
  assert.throws(() => prepareMoves(existing, [moves[0]]), /父子循环/)
})

test('refuses stale parent edits and unrelated new-task recommendations', () => {
  assert.throws(
    () =>
      prepareMoves(existing, [{ issueId: 'steps', fromParentId: null, parentId: 'verification' }]),
    /父任务已改变/
  )
  assert.throws(
    () =>
      makePlan(
        existing,
        {
          summary: '',
          groups: [],
          moves: [{ issueId: 'steps', parentId: null, reason: 'Unrelated to the new task.' }]
        },
        'verification'
      ),
    /超出本次范围/
  )
})
