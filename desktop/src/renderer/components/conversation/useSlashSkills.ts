import { useMemo } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { usePluginStore } from '../../stores/pluginStore'
import { useSkillsStore, type SkillEntry } from '../../stores/skillsStore'
import { fuzzyScore } from '../../utils/fuzzyMatch'
import { normalizeSkillName, skillIconUrl } from '../../utils/skillIcon'

export interface SlashSkillInfo {
  name: string
  description: string
  iconUrl?: string | null
  displayName?: string | null
  path?: string | null
  sourceLabel?: string | null
}

function skillSourceLabel(skill: SkillEntry, t: ReturnType<typeof useT>): string {
  if (skill.source === 'plugin') return skill.pluginDisplayName || t('plugins.source.plugin')
  if (skill.source === 'builtin') return t('skills.source.system')
  if (skill.source === 'workspace') return t('skills.source.workspace')
  return t('skills.source.user')
}

export function filterSlashSkills(skills: SlashSkillInfo[], query: string): SlashSkillInfo[] {
  const trimmed = query.trim().replaceAll('\\', '/')
  if (!trimmed) return skills

  const terms = trimmed.toLowerCase().split(/\s+/)
  return skills
    .map((skill) => {
      const path = skill.path?.replaceAll('\\', '/') ?? ''
      const root = path.lastIndexOf('/skills/')
      const relative = root < 0 ? path : path.slice(root + '/skills/'.length).replace(/\/SKILL\.md$/i, '')
      const prefix = skill.name.toLowerCase().startsWith(terms[0])
      let score = 0
      for (const term of terms) {
        const best = Math.max(
          fuzzyScore(skill.name, term),
          fuzzyScore(skill.displayName ?? '', term),
          fuzzyScore(term.includes('/') ? path : relative, term)
        )
        if (!best) return { skill, prefix, score: 0 }
        score += best
      }
      return { skill, prefix, score }
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => Number(b.prefix) - Number(a.prefix) || b.score - a.score)
    .map(({ skill }) => skill)
}

export function useSlashSkills(): SlashSkillInfo[] {
  const t = useT()
  const skills = useSkillsStore((s) => s.skills)
  const plugins = usePluginStore((s) => s.plugins)
  return useMemo(
    () =>
      skills
        .filter((skill) => skill.enabled)
        .map((skill) => ({
          name: normalizeSkillName(skill.name),
          description: skill.description,
          displayName: skill.displayName,
          path: skill.path,
          sourceLabel: skillSourceLabel(skill, t),
          iconUrl: skillIconUrl(skill, plugins)
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [plugins, skills, t]
  )
}
