const KEEPS_LIST_KEY = 'orca.openPluginPage.keepsWorkspaceList'

/** Whether the open page keeps the workspace list, saved so a restart draws it before plugins load. */
export function readPluginPageKeepsList(): boolean {
  try {
    return window.localStorage.getItem(KEEPS_LIST_KEY) !== null
  } catch {
    return false
  }
}

export function savePluginPageKeepsList(keeps: boolean): void {
  try {
    if (keeps) {
      window.localStorage.setItem(KEEPS_LIST_KEY, '1')
    } else {
      window.localStorage.removeItem(KEEPS_LIST_KEY)
    }
  } catch {
    // Storage can be blocked; only the first frame after a restart is lost.
  }
}
