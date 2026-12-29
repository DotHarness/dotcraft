import { BookOpen, Bot, Folder, Globe, ListTodo, Pencil, Search, Wrench, type LucideIcon } from 'lucide-react'
import { TerminalGlyph } from '@renderer/components/ui/TerminalGlyph'

const TOOL_ICONS: Readonly<Record<string, LucideIcon>> = {
  Exec: TerminalGlyph,
  ReadFile: BookOpen,
  SkillView: BookOpen,
  GrepFiles: Search,
  FindFiles: Folder,
  WriteFile: Pencil,
  EditFile: Pencil,
  WebSearch: Globe,
  WebFetch: Globe,
  SpawnAgent: Bot,
  TodoWrite: ListTodo,
}

/** Telemetry carries a tool's name and source, not its presentation, so only built-in names get an activity icon. */
export function ToolIcon({ tool, source, className }: { tool: string; source: string; className?: string }) {
  const Icon = (source === 'builtin' && TOOL_ICONS[tool]) || Wrench
  return <Icon size={16} strokeWidth={1.6} className={className} aria-hidden="true" />
}
