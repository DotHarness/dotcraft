import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ChatsFolderRow, splitPathForMiddleEllipsis } from '../components/settings/panels/ChatsFolderRow'
import { useToastStore } from '../stores/toastStore'
import { installDesktopApiMock } from './desktopApiMock'

describe('splitPathForMiddleEllipsis', () => {
  it('keeps the last two segments intact for deep Windows and POSIX paths', () => {
    expect(splitPathForMiddleEllipsis('C:\\Users\\Alex\\Documents\\DotCraft\\Chats')).toEqual({
      prefix: 'C:\\Users\\Alex\\Documents',
      tail: '\\DotCraft\\Chats'
    })
    expect(splitPathForMiddleEllipsis('/Users/alex/Documents/DotCraft/Chats')).toEqual({
      prefix: '/Users/alex/Documents',
      tail: '/DotCraft/Chats'
    })
  })

  it('keeps short paths unsplit in the tail segment', () => {
    expect(splitPathForMiddleEllipsis('D:\\Chats')).toEqual({
      prefix: '',
      tail: 'D:\\Chats'
    })
    expect(splitPathForMiddleEllipsis('/workspace/chats')).toEqual({
      prefix: '',
      tail: '/workspace/chats'
    })
  })
})

describe('ChatsFolderRow', () => {
  beforeEach(() => {
    useToastStore.setState({ toasts: [] })
    installDesktopApiMock({})
  })

  it('saves a picked custom folder and resets back to the default folder', async () => {
    const pickFolder = vi.fn().mockResolvedValue('D:\\Workspaces\\DotCraft\\Chats')
    const settingsSet = vi.fn().mockResolvedValue(undefined)
    const getChatsFolder = vi.fn()
      .mockResolvedValueOnce({
        path: 'C:\\Users\\Alex\\Documents\\DotCraft\\Chats',
        customized: false
      })
      .mockResolvedValueOnce({
        path: 'D:\\Workspaces\\DotCraft\\Chats',
        customized: true
      })
      .mockResolvedValueOnce({
        path: 'C:\\Users\\Alex\\Documents\\DotCraft\\Chats',
        customized: false
      })
    window.api.workspace.pickFolder = pickFolder
    window.api.workspace.getChatsFolder = getChatsFolder
    window.api.settings.set = settingsSet

    render(
      <LocaleProvider>
        <ChatsFolderRow />
      </LocaleProvider>
    )

    await screen.findByText('\\DotCraft\\Chats')
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    await waitFor(() => {
      expect(settingsSet).toHaveBeenCalledWith({ chatsFolder: 'D:\\Workspaces\\DotCraft\\Chats' })
      expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    await waitFor(() => {
      expect(settingsSet).toHaveBeenCalledWith({ chatsFolder: '' })
      expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull()
    })
  })
})
