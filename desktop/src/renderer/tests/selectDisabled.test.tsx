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
})
