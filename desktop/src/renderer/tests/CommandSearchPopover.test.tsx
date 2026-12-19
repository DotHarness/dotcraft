import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CommandSearchPopover } from '../components/conversation/CommandSearchPopover'
import { LocaleProvider } from '../contexts/LocaleContext'
import type { ActiveDesktopPluginCommand } from '../plugins/desktopPluginRegistry'
import { useSkillsStore } from '../stores/skillsStore'

const plan = { id: 'plan', label: 'Plan', description: 'Create a plan' }
const play = { id: 'play', label: 'Play', description: 'Start playback' }
const skill = { name: 'plan', description: '' }
const command: ActiveDesktopPluginCommand = {
  pluginId: 'fixture',
  revision: 'a'.repeat(64),
  host: { plugin: { displayName: 'Fixture' } } as ActiveDesktopPluginCommand['host'],
  contributionKey: 'fixture:plan',
  id: 'plan',
  label: { default: 'Plan' },
  execute: vi.fn()
}

function wrapper({ children }: { children: ReactNode }): JSX.Element {
  return <LocaleProvider loadSettings={false}>{children}</LocaleProvider>
}

function press(key: string, options: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(window, { key, ...options })
}

describe('CommandSearchPopover', () => {
  it('leaves composition, shortcuts and space to the editor', () => {
    const onDismiss = vi.fn()
    const onSelectSystemAction = vi.fn()
    render(
      <CommandSearchPopover
        visible loading={false} query="" systemActions={[plan, play]}
        onSelectSystemAction={onSelectSystemAction} onDismiss={onDismiss}
      />,
      { wrapper }
    )

    expect(press('Enter', { isComposing: true })).toBe(true)
    expect(press('Escape', { keyCode: 229 })).toBe(true)
    expect(press('Tab', { shiftKey: true })).toBe(true)
    expect(press('Enter', { shiftKey: true })).toBe(true)
    expect(press(' ')).toBe(true)
    expect(onSelectSystemAction).not.toHaveBeenCalled()
    expect(onDismiss).not.toHaveBeenCalled()
    expect(press('Escape')).toBe(false)
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  it('cycles through available results across groups while loading, skipping status rows', () => {
    const onSelectSystemAction = vi.fn()
    const onSelectDesktopCommand = vi.fn()
    const onSelectSkill = vi.fn()
    render(
      <CommandSearchPopover
        visible loading query="" systemActions={[plan]} desktopCommands={[command]} skills={[skill]}
        onSelectSystemAction={onSelectSystemAction} onSelectDesktopCommand={onSelectDesktopCommand}
        onSelectSkill={onSelectSkill} onDismiss={vi.fn()}
      />,
      { wrapper }
    )

    expect(screen.getAllByRole('option')).toHaveLength(3)
    expect(press('ArrowUp')).toBe(false)
    expect(press('Tab')).toBe(false)
    expect(onSelectSkill).toHaveBeenCalledWith(skill.name)
    press('ArrowDown')
    expect(press('Enter')).toBe(false)
    expect(onSelectSystemAction).toHaveBeenCalledWith(plan.id)
    press('ArrowDown')
    press('Enter')
    expect(onSelectDesktopCommand).toHaveBeenCalledWith(command.contributionKey)
  })

  it('preserves identity across refreshes, but resets on query change, removal and reopen', () => {
    const onSelectSystemAction = vi.fn()
    const onSelectSkill = vi.fn()
    const props = { onSelectSystemAction, onSelectSkill, onDismiss: vi.fn(), loading: false, visible: true, query: '' }
    const { rerender } = render(<CommandSearchPopover {...props} skills={[skill]} />, { wrapper })

    rerender(<CommandSearchPopover {...props} systemActions={[plan]} skills={[{ ...skill }]} />)
    press('Enter')
    expect(onSelectSkill).toHaveBeenCalledWith(skill.name)
    rerender(<CommandSearchPopover {...props} query="pl" systemActions={[plan, play]} skills={[skill]} />)
    press('Enter')
    expect(onSelectSystemAction).toHaveBeenLastCalledWith(plan.id)
    press('ArrowDown')
    rerender(<CommandSearchPopover {...props} query="pl" systemActions={[play, plan]} />)
    press('Tab')
    expect(onSelectSystemAction).toHaveBeenLastCalledWith(play.id)
    rerender(<CommandSearchPopover {...props} query="pl" systemActions={[plan]} />)
    press('Enter')
    expect(onSelectSystemAction).toHaveBeenLastCalledWith(plan.id)
    rerender(<CommandSearchPopover {...props} query="pl" visible={false} systemActions={[plan]} />)
    expect(press('Enter')).toBe(true)
    rerender(<CommandSearchPopover {...props} query="pl" systemActions={[play, plan]} />)
    press('Enter')
    expect(onSelectSystemAction).toHaveBeenLastCalledWith(play.id)
  })

  it('only changes keyboard selection on mouse movement and prevents focus transfer on press', () => {
    const onSelectSystemAction = vi.fn()
    render(
      <CommandSearchPopover
        visible loading={false} query="" systemActions={[plan, play]}
        onSelectSystemAction={onSelectSystemAction} onDismiss={vi.fn()}
      />,
      { wrapper }
    )
    const row = screen.getByRole('option', { name: /Create a plan/ })
    press('ArrowDown')
    fireEvent.mouseEnter(row)
    expect(row).toHaveAttribute('aria-selected', 'false')
    fireEvent.mouseMove(row)
    expect(row).toHaveAttribute('aria-selected', 'true')
    expect(fireEvent.mouseDown(row)).toBe(false)
    fireEvent.click(row)
    expect(onSelectSystemAction).toHaveBeenCalledWith(plan.id)
  })

  it('keeps single-word misses open and dismisses unmatched phrases after loading', () => {
    const query = 'unknown words'
    const onDismiss = vi.fn()
    const props = { visible: true, onDismiss, systemActions: [plan], onSelectSystemAction: vi.fn() }
    const { rerender } = render(<CommandSearchPopover {...props} loading={false} query="unknown" />, { wrapper })
    expect(screen.getByRole('status')).toBeTruthy()
    expect(press('Enter')).toBe(true)
    expect(press('Tab')).toBe(true)
    rerender(<CommandSearchPopover {...props} loading query={query} />)
    expect(press('ArrowDown')).toBe(true)
    expect(onDismiss).not.toHaveBeenCalled()
    rerender(<CommandSearchPopover {...props} loading={false} query={query} />)
    expect(onDismiss).toHaveBeenCalledOnce()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('offers retry without treating the error row as a match', () => {
    const initial = useSkillsStore.getState()
    const fetchSkills = vi.fn(async () => {})
    useSkillsStore.setState({ error: 'unavailable', fetchSkills })
    const { unmount } = render(
      <CommandSearchPopover
        visible loading={false} query="unknown words" skills={[]}
        onSelectSkill={vi.fn()} onDismiss={vi.fn()}
      />,
      { wrapper }
    )
    try {
      expect(press('Enter')).toBe(true)
      expect(fetchSkills).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button'))
      expect(fetchSkills).toHaveBeenCalledOnce()
    } finally {
      unmount()
      useSkillsStore.setState(initial)
    }
  })
})
