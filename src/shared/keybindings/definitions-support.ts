import type { PlatformBindings, KeybindingActionId } from './types'

export function platformBindings(bindings: readonly string[]): PlatformBindings {
  return {
    darwin: bindings,
    linux: bindings,
    win32: bindings
  }
}

// Each digit-index action is one remappable row: canonicalize to 1, but match any digit 1–9.
export const DIGIT_INDEX_ACTION_IDS: readonly KeybindingActionId[] = [
  'tab.selectByIndex',
  'workspace.selectByIndex'
]

export const DIGIT_INDEX_KEY_PATTERN = /^[1-9]$/

export function isDigitIndexActionId(actionId: KeybindingActionId): boolean {
  return DIGIT_INDEX_ACTION_IDS.includes(actionId)
}

export function getKeybindingPlatform(platform: NodeJS.Platform): 'darwin' | 'linux' | 'win32' {
  return platform === 'darwin' ? 'darwin' : platform === 'win32' ? 'win32' : 'linux'
}

// Why: GNOME claims Ctrl+Alt+Left/Right for workspace switching; Ctrl+Alt+-/= avoids that and terminal Ctrl+_ (readline undo).
export const HISTORY_BACK_BINDINGS: PlatformBindings = {
  darwin: ['Mod+BracketLeft', 'Mod+Alt+ArrowLeft'],
  linux: ['Mod+Alt+Minus', 'Mod+Alt+ArrowLeft'],
  win32: ['Mod+Alt+ArrowLeft', 'Mod+Alt+Minus']
}

export const HISTORY_FORWARD_BINDINGS: PlatformBindings = {
  darwin: ['Mod+BracketRight', 'Mod+Alt+ArrowRight'],
  linux: ['Mod+Alt+Equal', 'Mod+Alt+ArrowRight'],
  win32: ['Mod+Alt+ArrowRight', 'Mod+Alt+Equal']
}

// Back/Forward take ⌘[ and ⌘] on Mac; panes keep them for when those are turned off.
export const PREVIOUS_PANE_BINDINGS: PlatformBindings = {
  darwin: ['Cmd+Ctrl+BracketLeft', 'Mod+BracketLeft'],
  linux: ['Mod+BracketLeft'],
  win32: ['Mod+BracketLeft']
}

export const NEXT_PANE_BINDINGS: PlatformBindings = {
  darwin: ['Cmd+Ctrl+BracketRight', 'Mod+BracketRight'],
  linux: ['Mod+BracketRight'],
  win32: ['Mod+BracketRight']
}
