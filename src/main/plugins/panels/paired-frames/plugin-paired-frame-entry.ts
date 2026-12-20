import type { WebContents } from 'electron'
import type { PluginFrameEntry } from '../../../../shared/plugins/frames/plugin-frame-bridge'
import {
  offersPairedFrame,
  type PluginPairedFrameState,
  type PluginPairedFrameTarget
} from '../../../../shared/plugins/frames/plugin-paired-frame'
import type { PluginFrameSurface } from '../../../../shared/plugins/frames/plugin-panel-shell'
import { rendererPanelOwner } from '../../../ipc/plugins/plugin-panel-owner-key'
import type { PluginService } from '../../plugin-service'
import { openPairedFrame, releasePairedFramesOf } from './plugin-paired-frame-sessions'

const watchedWindows = new WeakSet<WebContents>()

/** A window that closes, crashes or reloads takes its servers' frames with it. */
function watchWindow(sender: WebContents, ownerKey: string): void {
  if (watchedWindows.has(sender)) {
    return
  }
  watchedWindows.add(sender)
  const release = (): void => releasePairedFramesOf(ownerKey)
  sender.once('destroyed', release)
  sender.on('render-process-gone', release)
  sender.on('did-navigate', release)
}

/**
 * The paired server's own frame for this plugin, `paired` with the reason this Orca's copy shows
 * instead, or null when the plugin here does not offer paired frames (servers are then not asked).
 */
export async function openPluginFrameFromServer(
  service: PluginService,
  sender: WebContents,
  frame: {
    pluginKey: string
    surface: PluginFrameSurface
    id: string
    server: PluginPairedFrameTarget
  }
): Promise<{ entry: PluginFrameEntry } | { paired: PluginPairedFrameState } | null> {
  const { pluginKey, surface, id } = frame
  const html = await service.panels.readSource(pluginKey, surface, id).catch(() => null)
  if (html === null || !offersPairedFrame(html)) {
    return null
  }
  const ownerKey = rendererPanelOwner(sender.id)
  watchWindow(sender, ownerKey)
  const opened = await openPairedFrame({
    userDataPath: service.options.userDataPath,
    ownerKey,
    target: frame.server,
    pluginKey,
    surface,
    contributionId: id
  })
  if (!opened) {
    return null
  }
  const { serverName } = opened
  const localVersion = service.findApprovedPlugin(pluginKey, true)?.manifest.version
  if (!('problem' in opened)) {
    const { sessionToken, guest, version } = opened
    const paired = { serverName, serverVersion: version, localVersion }
    return { entry: { html: '', sessionToken, guest, paired } }
  }
  const paired = { serverName, problem: opened.problem, localVersion }
  return opened.problem === 'offline'
    ? { entry: { html: '', sessionToken: '', paired } }
    : { paired }
}
