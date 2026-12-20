import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeybindingOverrides } from '../../../shared/keybindings/types'

type FakeWindow = {
  visible: boolean
  minimized: boolean
  isDestroyed: () => boolean
  isVisible: () => boolean
  isMinimized: () => boolean
  minimize: () => void
  restore: () => void
}

const os = vi.hoisted(() => {
  const windows: FakeWindow[] = []
  const focused: FakeWindow[] = []
  const calls: string[] = []
  const refused: string[] = []
  return { windows, focused, calls, refused, active: false, keys: new Map<string, () => void>() }
})

vi.mock('electron', () => ({
  app: {
    isActive: () => os.active,
    hide: () => os.calls.push('app.hide'),
    show: () => os.calls.push('app.show')
  },
  BrowserWindow: {
    getAllWindows: () => os.windows,
    getFocusedWindow: () => os.focused.at(0) ?? null
  },
  globalShortcut: {
    setSuspended: () => {},
    register: (key: string, run: () => void) => {
      if (os.refused.includes(key)) {
        return false
      }
      os.keys.set(key, run)
      return true
    },
    unregister: (key: string) => os.keys.delete(key)
  },
  ipcMain: {
    handle: (_channel: string, read: () => string[]) => (readRefused = read),
    on: () => {}
  }
}))

let readRefused: () => string[] = () => []
let keybindings: KeybindingOverrides = {}

function fakeWindow(): FakeWindow {
  const window: FakeWindow = {
    visible: true,
    minimized: false,
    isDestroyed: () => false,
    isVisible: () => window.visible,
    isMinimized: () => window.minimized,
    minimize: () => (window.minimized = true),
    restore: () => (window.minimized = false)
  }
  os.windows.push(window)
  return window
}

async function install(platform: NodeJS.Platform) {
  vi.stubGlobal('process', { ...process, platform, env: {} })
  vi.resetModules()
  const shortcut = await import('./app-visibility-shortcut')
  shortcut.installAppVisibilityShortcut({
    getKeybindings: () => keybindings,
    show: () => os.calls.push('show last window')
  })
  return shortcut
}

beforeEach(() => {
  for (const list of [os.windows, os.focused, os.calls, os.refused]) {
    list.length = 0
  }
  os.active = false
  os.keys.clear()
  keybindings = {}
})

describe('system-wide show/hide shortcut', () => {
  it('hides the Mac app in front, and unhides it before showing the last window', async () => {
    await install('darwin')
    fakeWindow()
    os.active = true
    os.keys.get('Cmd+`')?.()
    expect(os.calls).toEqual(['app.hide'])
    os.active = false
    os.keys.get('Cmd+`')?.()
    expect(os.calls).toEqual(['app.hide', 'app.show', 'show last window'])
  })

  it('shows an active Mac app whose only window is minimized', async () => {
    await install('darwin')
    fakeWindow().minimized = true
    os.active = true
    os.keys.get('Cmd+`')?.()
    expect(os.calls).toEqual(['app.show', 'show last window'])
  })

  it('minimizes every window off Mac and restores only those', async () => {
    keybindings = { 'app.toggleVisibility': ['Mod+Alt+O'] }
    await install('linux')
    const [first, second, already] = [fakeWindow(), fakeWindow(), fakeWindow()]
    already.minimized = true
    os.focused.push(first)
    os.keys.get('Ctrl+Alt+O')?.()
    expect([first.minimized, second.minimized]).toEqual([true, true])
    os.focused.length = 0
    os.keys.get('Ctrl+Alt+O')?.()
    expect([first.minimized, second.minimized, already.minimized]).toEqual([false, false, true])
  })

  it('follows changed keys, can be turned off, and reports refused ones', async () => {
    const shortcut = await install('darwin')
    os.refused.push('Cmd+Alt+O')
    keybindings = { 'app.toggleVisibility': ['Mod+Alt+O', 'Mod+Alt+P', 'DoubleTap+Shift'] }
    shortcut.registerAppVisibilityShortcut()
    expect([...os.keys.keys()]).toEqual(['Cmd+Alt+P'])
    expect(readRefused()).toEqual(['Mod+Alt+O', 'DoubleTap+Shift'])
    keybindings = { 'app.toggleVisibility': [] }
    shortcut.registerAppVisibilityShortcut()
    expect(os.keys.size).toBe(0)
    expect(readRefused()).toEqual([])
  })
})
