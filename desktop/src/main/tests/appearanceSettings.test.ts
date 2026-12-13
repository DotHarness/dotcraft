import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { resolveAppearanceSettings } from '../../shared/appearance'
import { loadSettings, saveSettings } from '../settings'

const getPath = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  app: { getPath, getLocale: () => 'en-US' }
}))

it('persists composer effects and pointer cursor preferences across settings loads', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'dotcraft-appearance-'))
  getPath.mockReturnValue(userData)
  try {
    expect(resolveAppearanceSettings(loadSettings()).pointerCursors).toBe(false)

    saveSettings({ composerEffects: 'plain', composerTyping: 'wake', pointerCursors: true })
    const saved = loadSettings()
    expect(saved).toMatchObject({ composerEffects: 'plain', composerTyping: 'wake', pointerCursors: true })

    saveSettings({ ...saved, pointerCursors: false })
    expect(resolveAppearanceSettings(loadSettings()).pointerCursors).toBe(false)
  } finally {
    await rm(userData, { recursive: true, force: true })
  }
})
