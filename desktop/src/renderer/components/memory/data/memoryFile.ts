import yaml from 'js-yaml'

export interface ParsedMemoryFile {
  name: string
  description: string
  type: string
  body: string
  invalidHeader: boolean
}

type YamlMap = Record<string, unknown>

function isMap(value: unknown): value is YamlMap {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
}

export function parseMemoryFile(source: string): ParsedMemoryFile {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const empty: ParsedMemoryFile = {
    name: '', description: '', type: '', body: normalized, invalidHeader: false
  }
  if (lines[0]?.trim() !== '---') return empty
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (end < 0) return empty

  const body = lines.slice(end + 1).join('\n').replace(/^\n+/, '')
  let header: unknown
  try {
    header = yaml.load(lines.slice(1, end).join('\n'), { schema: yaml.CORE_SCHEMA }) ?? {}
  } catch {
    header = null
  }
  if (!isMap(header)) return { ...empty, invalidHeader: true, body }

  const { name, description, metadata } = header
  const type = isMap(metadata) ? metadata.type : undefined
  return {
    name: text(name),
    description: text(description),
    type: text(type),
    body,
    invalidHeader: false
  }
}

export function memoryName(fileName: string): string {
  return fileName.replace(/\.md$/i, '')
}
