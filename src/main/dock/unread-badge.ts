import { app } from 'electron'
import { createDefaultLinuxLauncherBadge, type LinuxLauncherBadge } from './linux-launcher-badge'

let unreadCount = 0
let pluginCount = 0
let disposed = false
let linuxLauncherBadge: LinuxLauncherBadge | null = null

function supportsDockBadge(): boolean {
  return process.platform === 'darwin' || process.platform === 'linux'
}

function applyDockBadge(): void {
  const count = unreadCount + pluginCount
  if (process.platform === 'darwin') {
    const label = count === 0 ? '' : count > 99 ? '99+' : String(count)
    app.dock?.setBadge(label)
    return
  }
  if (process.platform === 'linux') {
    linuxLauncherBadge ??= createDefaultLinuxLauncherBadge()
    linuxLauncherBadge.setCount(count)
  }
}

export function setUnreadDockBadgeCount(count: number): void {
  if (!supportsDockBadge()) {
    return
  }

  unreadCount = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0

  applyDockBadge()
}

/** What plugins set with `badge.set`, added to Orca's own count; neither replaces the other. */
export function setPluginDockBadgeCount(count: number): void {
  if (disposed || count === pluginCount) {
    return
  }
  pluginCount = count
  applyDockBadge()
}

/** Quit path: lets the Linux helper hide the badge and exit instead of being orphaned. */
export function disposeUnreadDockBadge(): void {
  setPluginDockBadgeCount(0)
  disposed = true
  linuxLauncherBadge?.dispose()
  linuxLauncherBadge = null
}
