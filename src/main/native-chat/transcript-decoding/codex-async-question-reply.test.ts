import { expect, it } from 'vitest'
import { codexMessageBlocks } from '../../codex/structured/items/codex-structured-item-translation'
import { decodeCodexTranscriptLine } from './transcript-line-decoders-codex'

const REPLY = `<send_user_message_question_reply>\n${JSON.stringify([
  {
    question: '去哪儿？',
    answer: '厦门\n鼓浪屿',
    questionItemId: '["request_user_input_async","call_1",0]'
  },
  {
    question: '哪天？',
    answer: '周六',
    questionItemId: '["request_user_input_async","call_1",1]'
  }
])}\n</send_user_message_question_reply>`

it('projects typed and selected async answers identically in live items and transcripts', () => {
  const content = [{ type: 'text', text: REPLY }]
  const expected = [{ type: 'text', text: '> 去哪儿？\n\n厦门\n鼓浪屿\n\n> 哪天？\n\n周六' }]
  expect(codexMessageBlocks({ type: 'userMessage', id: 'u', content })).toEqual(expected)
  for (const record of [
    { type: 'response_item', payload: { type: 'message', role: 'user', content } },
    { type: 'event_msg', payload: { type: 'user_message', message: REPLY } },
    {
      type: 'event_msg',
      payload: { type: 'item_completed', item: { type: 'UserMessage', content } }
    },
    { type: 'message', role: 'user', content }
  ]) {
    expect(decodeCodexTranscriptLine(JSON.stringify(record), 'u')?.blocks).toEqual(expected)
  }
})

it('keeps ordinary text, malformed replies and assistant examples intact', () => {
  for (const text of [
    `${REPLY} extra`,
    REPLY.replace('"周六"', 'false'),
    REPLY.replace('request_user_input_async', 'other')
  ]) {
    const line = JSON.stringify({
      type: 'event_msg',
      payload: { type: 'user_message', message: text }
    })
    expect(decodeCodexTranscriptLine(line, 'u')?.blocks).toEqual([{ type: 'text', text }])
  }
  expect(codexMessageBlocks({ type: 'agentMessage', id: 'a', text: REPLY })).toEqual([
    { type: 'text', text: REPLY }
  ])
})
