import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { filterSlashSkills, useSlashSkills } from '../components/conversation/useSlashSkills'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useSkillsStore, type SkillEntry } from '../stores/skillsStore'

describe('composer skill search', () => {
  afterEach(() => {
    useSkillsStore.setState({ skills: [] })
  })

  it('excludes disabled skills and keeps the plugin source for available results', () => {
    const skill: SkillEntry = {
      name: 'review', description: '', path: 'skills/review/SKILL.md',
      source: 'plugin', pluginDisplayName: 'Fixture', enabled: true
    }
    useSkillsStore.setState({ skills: [skill, { ...skill, name: 'hidden', enabled: false }] })
    const { result } = renderHook(useSlashSkills, {
      wrapper: ({ children }) => <LocaleProvider loadSettings={false}>{children}</LocaleProvider>
    })
    expect(result.current).toMatchObject([{ name: 'review', sourceLabel: 'Fixture' }])
  })

  it('ranks a name prefix above display and path matches without searching descriptions', () => {
    const prefix = { name: 'review-changes', description: '' }
    const display = { name: 'inspect', displayName: 'Review', description: '' }
    const path = { name: 'lint', path: 'rev/lint', description: '' }
    const matches = filterSlashSkills([path, display, prefix, { name: 'other', description: 'Review' }], 'rev')
    expect(matches).toHaveLength(3)
    expect(matches[0]).toBe(prefix)
  })

  it('matches all terms across display name and path, ignoring shared manifest names', () => {
    const skill = { name: 'publish', displayName: '发布 工具', path: 'fixtures\\skills\\docs\\publish\\SKILL.md', description: '' }
    const other = { name: 'preview', path: 'fixtures/skills/docs/preview/SKILL.md', description: '' }
    const skills = [skill, other]
    expect(filterSlashSkills(skills, '工具 docs/pub')).toEqual([skill])
    expect(filterSlashSkills(skills, 'docs\\prev')).toEqual([other])
    expect(filterSlashSkills(skills, '发布 preview')).toEqual([])
    expect(filterSlashSkills(skills, 'skill')).toEqual([])
  })
})
