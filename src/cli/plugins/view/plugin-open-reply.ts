import type { PluginViewOpenResult } from '#shared/plugins/view/plugin-view-replies'

export function formatPluginOpenReply(result: PluginViewOpenResult): string {
  if (result.kind === 'panel') {
    const where = result.placement === 'page' ? 'as a full page in Orca' : "in Orca's right sidebar"
    return `Showing ${result.title} (${result.pluginKey}/${result.panelId}) ${where}.`
  }
  if (result.kind === 'editor') {
    return `Opened ${result.filePath} in ${result.title} (${result.pluginKey}/${result.editorId}).`
  }
  return (
    `${result.title} (${result.pluginKey}/${result.panelId}) on ${result.host}: Cmd/Ctrl-click to open ` +
    `it in your desktop's browser (single use, until ${result.expiresAt}):\n${result.url}`
  )
}
