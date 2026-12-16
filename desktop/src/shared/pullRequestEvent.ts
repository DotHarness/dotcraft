const OPEN_TAG = '<pull_request_event>'
const CLOSE_TAG = '</pull_request_event>'

export interface PullRequestEventFields {
  id: string
  label: string
  url: string
  summary: string
  instructions: string
  findings: string
}

export interface ParsedPullRequestEvent {
  id: string
  label: string
  url: string
  summary: string
}

function escapeElement(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

// Only '<' can open or close an envelope tag; leaving '>' literal preserves '> ' quote fences.
function escapeBlock(value: string): string {
  return value.replace(/[<\uFE64\uFF1C]/g, '&lt;')
}

function unescapeElement(value: string): string {
  return value.replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&')
}

function readElement(body: string, tag: string): string | null {
  const match = new RegExp(`^<${tag}>([^<\r\n]*)</${tag}>$`, 'm').exec(body)
  return match ? unescapeElement(match[1]) : null
}

export function formatPullRequestEvent(fields: PullRequestEventFields): string {
  return [
    OPEN_TAG,
    `<id>${escapeElement(fields.id)}</id>`,
    `<label>${escapeElement(fields.label)}</label>`,
    `<pull_request>${escapeElement(fields.url)}</pull_request>`,
    `<summary>${escapeElement(fields.summary)}</summary>`,
    '<instructions>',
    escapeBlock(fields.instructions),
    '</instructions>',
    '<findings>',
    escapeBlock(fields.findings),
    '</findings>',
    CLOSE_TAG
  ].join('\n')
}

export function parsePullRequestEvent(text: string | null | undefined): ParsedPullRequestEvent | null {
  if (!text) return null
  const trimmed = text.trim()
  if (!trimmed.startsWith(`${OPEN_TAG}\n`) || !trimmed.endsWith(`\n${CLOSE_TAG}`)) return null
  const body = trimmed.slice(OPEN_TAG.length + 1, -CLOSE_TAG.length - 1)
  const url = readElement(body, 'pull_request')
  if (!url) return null
  return {
    id: readElement(body, 'id') ?? '',
    label: readElement(body, 'label') ?? '',
    url,
    summary: readElement(body, 'summary') ?? ''
  }
}
