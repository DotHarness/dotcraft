import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Select } from '../components/ui/Select'

const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' }
]

describe('Select', () => {
  it('closes an open menu when it becomes disabled', async () => {
    const onValueChange = vi.fn()
    const { rerender } = render(<Select value="a" options={options} onValueChange={onValueChange} ariaLabel="Size" />)
    const trigger = screen.getByRole('combobox', { name: 'Size' })
    fireEvent.click(trigger)
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy())

    rerender(<Select value="a" options={options} onValueChange={onValueChange} ariaLabel="Size" disabled />)

    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('closes without reopening and does not open on an associated <label> click', async () => {
    render(
      <div>
        <label htmlFor="mode-select">Mode</label>
        <Select id="mode-select" value="a" options={options} onValueChange={vi.fn()} />
      </div>
    )
    const label = screen.getByText('Mode')
    const trigger = screen.getByRole('combobox', { name: 'Mode' })

    fireEvent.mouseDown(label)
    fireEvent.mouseUp(label)
    fireEvent.click(label)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy())

    fireEvent.mouseDown(label)
    fireEvent.mouseUp(label)
    fireEvent.click(label)
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })

  it('still opens when clicking the trigger directly inside a wrapping <label>', async () => {
    render(
      <label htmlFor="wrapped-select">
        <span>Choice</span>
        <Select id="wrapped-select" value="a" options={options} onValueChange={vi.fn()} />
      </label>
    )
    const trigger = screen.getByRole('combobox', { name: /Choice/ })
    fireEvent.click(trigger)
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy())

    const labelText = screen.getByText('Choice')
    fireEvent.mouseDown(labelText)
    fireEvent.mouseUp(labelText)
    fireEvent.click(labelText)
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })
})
