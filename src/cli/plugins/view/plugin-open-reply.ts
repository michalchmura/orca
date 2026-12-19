/** What `plugins.open` answers: desktop panels and editors, or a headless server's panel link. */
export type PluginOpenReply =
  | { pluginKey: string; kind: 'panel'; panelId: string; title: string }
  | { pluginKey: string; kind: 'editor'; editorId: string; title: string; filePath: string }
  | {
      pluginKey: string
      kind: 'link'
      panelId: string
      title: string
      url: string
      host: string
      expiresAt: string
    }

export function formatPluginOpenReply(result: PluginOpenReply): string {
  if (result.kind === 'panel') {
    return `Showing ${result.title} (${result.pluginKey}/${result.panelId}) in Orca's right sidebar.`
  }
  if (result.kind === 'editor') {
    return `Opened ${result.filePath} in ${result.title} (${result.pluginKey}/${result.editorId}).`
  }
  return (
    `${result.title} (${result.pluginKey}/${result.panelId}) on ${result.host}: Cmd/Ctrl-click to open ` +
    `it in your desktop's browser (single use, until ${result.expiresAt}):\n${result.url}`
  )
}
