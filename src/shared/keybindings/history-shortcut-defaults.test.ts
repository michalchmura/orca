import { describe, expect, it } from 'vitest'
import { KEYBINDING_DEFINITIONS } from './definitions'
import { getEffectiveKeybindingsForAction } from './effective'
import { findKeybindingConflicts } from './formatting'
import { keybindingMatchesAction } from './matching'
import { resolveWindowShortcutAction } from './window-shortcut-policy'

const CMD_BRACKET = { type: 'keyDown', key: '[', code: 'BracketLeft', meta: true }
const BACK = { type: 'worktreeHistoryNavigate', direction: 'back' }

describe('history shortcut defaults', () => {
  it('uses ⌘[ on Mac and leaves Ctrl+[ (Escape in a terminal) alone elsewhere', () => {
    expect(resolveWindowShortcutAction(CMD_BRACKET, 'darwin')).toEqual(BACK)
    const ctrlBracket = { ...CMD_BRACKET, meta: false, control: true }
    expect(resolveWindowShortcutAction(ctrlBracket, 'linux')).toBeNull()
    expect(resolveWindowShortcutAction(ctrlBracket, 'win32')).toBeNull()
  })

  it('can be turned off, which hands ⌘[ back to the panes and pages that used it', () => {
    const off = { 'worktree.history.back': [], 'worktree.history.forward': [] }
    expect(resolveWindowShortcutAction(CMD_BRACKET, 'darwin', off)).toBeNull()
    expect(getEffectiveKeybindingsForAction('terminal.focusPreviousPane', 'darwin', off)).toEqual([
      'Cmd+Ctrl+BracketLeft',
      'Mod+BracketLeft'
    ])
  })

  it('keeps ⌃⌘[ and ⌃⌘] for terminal panes, which no other action uses', () => {
    for (const [key, code, action] of [
      ['[', 'BracketLeft', 'terminal.focusPreviousPane'],
      [']', 'BracketRight', 'terminal.focusNextPane']
    ] as const) {
      const input = { type: 'keyDown', key, code, meta: true, control: true }
      expect(resolveWindowShortcutAction(input, 'darwin')).toBeNull()
      expect(
        KEYBINDING_DEFINITIONS.filter((definition) =>
          keybindingMatchesAction(definition.id, input, 'darwin')
        ).map((definition) => definition.id)
      ).toEqual([action])
    }
  })

  it('yields to a key the user already gave to another action', () => {
    const mine = { 'sidebar.left.toggle': ['Mod+BracketLeft'], 'zoom.reset': ['Mod+Backquote'] }
    expect(getEffectiveKeybindingsForAction('worktree.history.back', 'darwin', mine)).toEqual([
      'Mod+Alt+ArrowLeft'
    ])
    expect(getEffectiveKeybindingsForAction('app.toggleVisibility', 'darwin', mine)).toEqual([])
  })

  it('lets ⌘[ be saved again for Back although panes share it by default', () => {
    const saved = { 'worktree.history.back': ['Mod+BracketLeft'] }
    expect(
      findKeybindingConflicts('darwin', saved, { includeMainProcessInterception: true })
    ).toEqual([])
  })
})
