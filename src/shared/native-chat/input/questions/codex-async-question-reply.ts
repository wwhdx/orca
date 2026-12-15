import { escapeTerminalControlCharacters } from '../../../terminal/output/terminal-control-character-escape'
import { CODEX_ASYNC_QUESTION_TOOL } from './codex-async-question-input'
import { askAnswerQuote } from './native-chat-ask-answer'

const OPEN = '<send_user_message_question_reply>'
const CLOSE = '</send_user_message_question_reply>'

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** An ordinary message retires all pending questions. A malformed reply retires none. */
export function codexAsyncReplyItems(text: string): unknown[] | null {
  const body = text.trim()
  if (!body.startsWith(OPEN) || !body.endsWith(CLOSE)) {
    return null
  }
  const items = parseJson(body.slice(OPEN.length, -CLOSE.length))
  return Array.isArray(items) ? items : []
}

export function codexAsyncReplyId(item: unknown): [string, number] | null {
  if (
    !item ||
    typeof item !== 'object' ||
    !('questionItemId' in item) ||
    typeof item.questionItemId !== 'string'
  ) {
    return null
  }
  const id = parseJson(item.questionItemId)
  return Array.isArray(id) &&
    id.length === 3 &&
    id[0] === CODEX_ASYNC_QUESTION_TOOL &&
    typeof id[1] === 'string' &&
    id[1].length > 0 &&
    Number.isSafeInteger(id[2]) &&
    id[2] >= 0
    ? [id[1], id[2]]
    : null
}

/** Match Orca's quoted answer format without exposing private routing IDs in chat. */
export function codexUserMessageText(text: string): string {
  const items = codexAsyncReplyItems(text)
  if (!items?.length) {
    return text
  }
  const pairs: string[] = []
  for (const item of items) {
    if (
      !item ||
      typeof item !== 'object' ||
      !codexAsyncReplyId(item) ||
      !('question' in item) ||
      typeof item.question !== 'string' ||
      !item.question.trim() ||
      !('answer' in item) ||
      typeof item.answer !== 'string' ||
      !item.answer.trim()
    ) {
      return text
    }
    const quote = askAnswerQuote({ question: item.question, multiSelect: false, options: [] })
    pairs.push(quote + item.answer.replaceAll('\r\n', '\n'))
  }
  // Decoding JSON can introduce terminal controls that were escaped in the source.
  return escapeTerminalControlCharacters(pairs.join('\n\n'))
}
