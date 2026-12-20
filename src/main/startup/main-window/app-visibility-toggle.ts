import { installAppVisibilityShortcut } from '../../window/activation/app-visibility-shortcut'
import { focusedFullWindow } from '../../window/app-window-registry'
import { mainProcessState as state } from '../main-process-state'
import { focusExistingWindow, isWindowRevealBlocked } from './main-window-actions'

/** The system-wide shortcut: hides Orca when it is in front, else brings back the window used last. */
export function installAppVisibilityToggle(): void {
  if (state.isServeMode) {
    return
  }
  installAppVisibilityShortcut({
    getKeybindings: () => state.core.keybindings?.getOverrides(),
    show: () => {
      if (!isWindowRevealBlocked()) {
        focusExistingWindow({}, () => focusedFullWindow()?.window ?? null)
      }
    }
  })
}
