import type { JSX } from 'react'
import {
  BookOpen,
  Braces,
  Brain,
  ChartColumn,
  CircleDollarSign,
  Dumbbell,
  Earth,
  FlaskConical,
  Flower2,
  Folder,
  FolderOpen,
  Globe,
  GraduationCap,
  Heart,
  HeartPulse,
  Luggage,
  Music,
  Palette,
  PawPrint,
  Pencil,
  PenLine,
  Plane,
  Popcorn,
  Scale,
  ScrollText,
  SlidersHorizontal,
  Sprout,
  SquareTerminal,
  Stethoscope,
  Weight,
  Wrench,
  type LucideIcon
} from 'lucide-react'
import type { ProjectAppearance, ProjectColor, ProjectIcon } from '../../../shared/projectAppearance'

export const PROJECT_ICON_GLYPHS: Record<ProjectIcon, LucideIcon> = {
  folder: Folder,
  'currency-dollar': CircleDollarSign,
  book: BookOpen,
  'graduation-cap': GraduationCap,
  edit: Pencil,
  writing: PenLine,
  function: Braces,
  terminal: SquareTerminal,
  music: Music,
  popcorn: Popcorn,
  customize: SlidersHorizontal,
  palette: Palette,
  stethoscope: Stethoscope,
  health: HeartPulse,
  lotus: Flower2,
  suitcase: Luggage,
  'bar-chart': ChartColumn,
  kettlebell: Weight,
  dumbbell: Dumbbell,
  logs: ScrollText,
  scale: Scale,
  'desk-globe': Earth,
  plane: Plane,
  globe: Globe,
  wrench: Wrench,
  paw: PawPrint,
  flask: FlaskConical,
  brain: Brain,
  heart: Heart,
  plant: Sprout
}

export const PROJECT_ICON_KEYWORDS: Record<ProjectIcon, readonly string[]> = {
  folder: ['files', 'documents', 'project', 'workspace'],
  'currency-dollar': ['money', 'finance', 'budget', 'billing'],
  book: ['reading', 'docs', 'study', 'library'],
  'graduation-cap': ['school', 'education', 'course', 'learn'],
  edit: ['pencil', 'draft', 'notes', 'drawing'],
  writing: ['pen', 'author', 'journal', 'essay', 'blog'],
  function: ['code', 'brackets', 'api', 'programming'],
  terminal: ['shell', 'cli', 'console', 'command'],
  music: ['audio', 'song', 'sound'],
  popcorn: ['movie', 'film', 'entertainment'],
  customize: ['settings', 'config', 'sliders', 'tune'],
  palette: ['design', 'art', 'color', 'ui'],
  stethoscope: ['medical', 'doctor', 'diagnosis'],
  health: ['fitness', 'heartbeat', 'monitor', 'wellness'],
  lotus: ['flower', 'calm', 'meditation', 'yoga'],
  suitcase: ['work', 'business', 'travel', 'job'],
  'bar-chart': ['analytics', 'data', 'metrics', 'dashboard', 'stats'],
  kettlebell: ['weight', 'gym', 'training'],
  dumbbell: ['gym', 'fitness', 'workout'],
  logs: ['scroll', 'records', 'changelog', 'notes'],
  scale: ['legal', 'law', 'balance', 'compliance'],
  'desk-globe': ['world', 'earth', 'map', 'geography'],
  plane: ['flight', 'trip', 'travel', 'deploy'],
  globe: ['web', 'internet', 'website', 'i18n'],
  wrench: ['tools', 'build', 'repair', 'maintenance'],
  paw: ['pet', 'animal', 'dog', 'cat'],
  flask: ['science', 'experiment', 'lab', 'research'],
  brain: ['ai', 'ml', 'thinking', 'idea'],
  heart: ['love', 'favorite', 'care'],
  plant: ['garden', 'growth', 'green', 'nature']
}

export function projectIconLabelKey(icon: ProjectIcon): string {
  return `projectAppearance.icon.${icon}`
}

export function projectColorLabelKey(color: ProjectColor): string {
  return `projectAppearance.color.${color}`
}

const EMOJI_FONT_FAMILY = "'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif"

export function projectColorValue(color: ProjectColor): string | undefined {
  return color === 'default' ? undefined : `var(--project-color-${color})`
}

export function ProjectMarkerIcon({
  appearance,
  open = false,
  size = 15,
  strokeWidth = 1.7
}: {
  appearance: ProjectAppearance
  open?: boolean
  size?: number
  strokeWidth?: number
}): JSX.Element {
  const { marker } = appearance
  if (marker.kind === 'emoji') {
    return (
      <span
        aria-hidden
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: size + 1,
          height: size + 1,
          fontFamily: EMOJI_FONT_FAMILY,
          fontSize: size - 1,
          lineHeight: 1
        }}
      >
        {marker.emoji}
      </span>
    )
  }
  const Glyph = marker.icon === 'folder' && open ? FolderOpen : PROJECT_ICON_GLYPHS[marker.icon]
  return (
    <Glyph
      size={size}
      strokeWidth={strokeWidth}
      aria-hidden
      style={{ color: projectColorValue(appearance.color) }}
    />
  )
}
