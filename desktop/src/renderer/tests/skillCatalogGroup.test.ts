import { describe, expect, it } from 'vitest'
import { filterLocalSkills } from '../components/skills/SkillsView'
import type { SkillEntry } from '../stores/skillsStore'

function skill(name: string, source: SkillEntry['source'], extra: Partial<SkillEntry> = {}): SkillEntry {
  return { name, description: name, source, enabled: true, path: `/skills/${name}/SKILL.md`, ...extra }
}

const skills = [
  skill('guide', 'builtin'),
  skill('review-tools', 'plugin', { pluginId: 'review-tools' }),
  skill('notes', 'user'),
  skill('repo-skill', 'workspace')
]

const names = (entries: SkillEntry[]): string[] => entries.map((entry) => entry.name)

describe('filterLocalSkills', () => {
  it('leaves plugin skills to their plugin', () => {
    expect(names(filterLocalSkills(skills, '', 'all'))).toEqual([
      'guide',
      'notes',
      'repo-skill'
    ])
    expect(names(filterLocalSkills(skills, '', 'system'))).toEqual(['guide'])
    expect(names(filterLocalSkills(skills, '', 'personal'))).toEqual(['notes', 'repo-skill'])
  })
})
