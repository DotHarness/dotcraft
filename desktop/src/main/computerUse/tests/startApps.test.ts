import { describe, expect, it } from 'vitest'
import { toDesktopApps } from '../startApps'

describe('toDesktopApps', () => {
  it('identifies packaged and desktop apps, marks running ones and drops everything computer use cannot open', () => {
    const own = 'C:\\Apps\\DotCraft\\DotCraft.exe'
    const apps = toDesktopApps({
      apps: [
        { name: 'Notepad', appId: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App', target: null },
        { name: 'Calculator', appId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', target: null },
        { name: 'Native Tools Command Prompt', appId: 'tools', target: 'C:\\Windows\\System32\\cmd.exe' },
        { name: 'Command Prompt', appId: 'cmd', target: 'C:\\Windows\\system32\\cmd.exe' },
        { name: 'Uninstall Example', appId: 'uninstall', target: 'C:\\Apps\\Example\\unins000.exe' },
        { name: 'Example website', appId: 'https://example.com/', target: 'https://example.com/' },
        { name: 'DotCraft', appId: 'dotcraft', target: own }
      ],
      running: [
        'C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2410.1.0_x64__8wekyb3d8bbwe\\Notepad\\Notepad.exe',
        'C:\\WINDOWS\\System32\\cmd.exe'
      ]
    }, own)

    expect(apps).toEqual([
      { id: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', displayName: 'Calculator', isRunning: false },
      { id: 'C:\\Windows\\system32\\cmd.exe', displayName: 'Command Prompt', isRunning: true },
      { id: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App', displayName: 'Notepad', isRunning: true }
    ])
  })
})
