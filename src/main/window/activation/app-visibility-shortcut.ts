import { app, BrowserWindow, globalShortcut, ipcMain } from 'electron'
import { getEffectiveKeybindingsForAction } from '../../../shared/keybindings/effective'
import type { KeybindingOverrides } from '../../../shared/keybindings/types'
import { toElectronAccelerator } from '../../menu/app-menu-shortcut-hint'
import { isBackgroundLaunch } from './foreground-activation-policy'

type AppVisibilityOptions = {
  getKeybindings: () => KeybindingOverrides | undefined
  show: () => void
}

let options: AppVisibilityOptions | null = null
let registered: string[] = []
let failedBindings: string[] = []
let minimizedWindows: BrowserWindow[] = []

function visibleWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (window) => !window.isDestroyed() && window.isVisible() && !window.isMinimized()
  )
}

function isAppInFront(): boolean {
  return process.platform === 'darwin'
    ? app.isActive() && visibleWindows().length > 0
    : BrowserWindow.getFocusedWindow() !== null
}

function hideApp(): void {
  if (process.platform === 'darwin') {
    app.hide()
    return
  }
  // Minimizing hands focus to the previous app and keeps the taskbar entry.
  minimizedWindows = visibleWindows()
  minimizedWindows.forEach((window) => window.minimize())
}

export function toggleAppVisibility(): void {
  if (isAppInFront()) {
    hideApp()
    return
  }
  if (process.platform === 'darwin') {
    app.show()
  }
  for (const window of minimizedWindows) {
    if (!window.isDestroyed() && window.isMinimized()) {
      window.restore()
    }
  }
  minimizedWindows = []
  options?.show()
}

/** Registers the current keys with the OS; runs again whenever shortcuts change. */
export function registerAppVisibilityShortcut(): void {
  if (!options) {
    return
  }
  // Registering fails while the shortcut recorder has handling suspended.
  globalShortcut.setSuspended(false)
  registered.forEach((accelerator) => globalShortcut.unregister(accelerator))
  registered = []
  failedBindings = []
  const bindings = getEffectiveKeybindingsForAction(
    'app.toggleVisibility',
    process.platform,
    options.getKeybindings()
  )
  for (const binding of bindings) {
    const accelerator = toElectronAccelerator(binding, process.platform)
    if (accelerator && tryRegister(accelerator)) {
      registered.push(accelerator)
    } else {
      failedBindings.push(binding)
    }
  }
}

function tryRegister(accelerator: string): boolean {
  try {
    return globalShortcut.register(accelerator, toggleAppVisibility)
  } catch (error) {
    console.warn(`[window] Could not register the show/hide shortcut ${accelerator}:`, error)
    return false
  }
}

export function installAppVisibilityShortcut(next: AppVisibilityOptions): void {
  if (options || isBackgroundLaunch()) {
    return
  }
  options = next
  ipcMain.handle('keybindings:getUnregisteredSystemBindings', () => failedBindings)
  ipcMain.on('ui:setShortcutRecorderFocused', (_event, recording: unknown) =>
    globalShortcut.setSuspended(recording === true)
  )
  registerAppVisibilityShortcut()
}
