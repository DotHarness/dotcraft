// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { LocaleProvider } from '../contexts/LocaleContext'
import { SpaceProjectPicker, type SpaceProjectOption } from '../components/conductor/SpaceProjectPicker'

afterEach(() => {
  cleanup()
})

function makeOption(index: number, overrides?: Partial<SpaceProjectOption>): SpaceProjectOption {
  const path = `/work/project-${index}`
  const project: WorkspaceProjectSummary = {
    projectId: `proj-${index}`,
    kind: 'local',
    path,
    name: `Project ${index}`,
    state: 'secondary',
    running: true,
    loaded: true,
    threadCount: 0,
    threads: [],
    pinned: false
  }
  return {
    id: project.projectId!,
    project,
    label: project.name,
    description: path,
    isChat: false,
    ...overrides
  }
}

function Harness({
  options,
  onSelect,
  onClose
}: {
  options: SpaceProjectOption[]
  onSelect: (option: SpaceProjectOption) => void
  onClose: () => void
}): JSX.Element {
  const triggerRef = useRef<HTMLButtonElement>(null)
  return (
    <LocaleProvider loadSettings={false}>
      <button ref={triggerRef} type="button">Add project</button>
      <SpaceProjectPicker options={options} triggerRef={triggerRef} onSelect={onSelect} onClose={onClose} />
    </LocaleProvider>
  )
}

it('navigates with arrow keys, selects with Enter, and closes on Escape', () => {
  const onSelect = vi.fn()
  const onClose = vi.fn()
  const options = [makeOption(1), makeOption(2)]
  render(<Harness options={options} onSelect={onSelect} onClose={onClose} />)

  const menu = screen.getByRole('menu')
  fireEvent.keyDown(menu, { key: 'ArrowDown' })
  fireEvent.keyDown(menu, { key: 'Enter' })
  expect(onSelect).toHaveBeenCalledWith(options[1])

  fireEvent.keyDown(document, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('shows search filtering when more than five projects are available', () => {
  const onSelect = vi.fn()
  const options = [1, 2, 3, 4, 5, 6].map((n) => makeOption(n))
  render(<Harness options={options} onSelect={onSelect} onClose={vi.fn()} />)

  const search = screen.getByRole('textbox')
  fireEvent.change(search, { target: { value: 'project-6' } })
  const items = screen.getAllByRole('menuitem')
  expect(items).toHaveLength(1)
  fireEvent.click(items[0])
  expect(onSelect).toHaveBeenCalledWith(options[5])
})
