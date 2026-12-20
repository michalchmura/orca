import { createHash } from 'node:crypto'
import {
  parsePluginFrameUrl,
  pluginFrameKey,
  pluginFrameUrl
} from '../../../../shared/plugins/frames/plugin-frame-guest'
import {
  buildPluginGuestShellHtml,
  type PluginFrameSurface
} from '../../../../shared/plugins/frames/plugin-panel-shell'
import type { PluginFrameTheme } from '../../../../shared/plugins/frames/plugin-frame-bridge'
import { bufferedResponse, notFound } from '../frame-serving/plugin-frame-responses'
import { HTML_CONTENT_TYPE } from '../frame-serving/plugin-frame-content-types'

export type PluginPairedFrameSource = {
  environmentId: string
  serverName: string
  pluginKey: string
  surface: PluginFrameSurface
  contributionId: string
  html: string
}

type Document = { html: string; surface: PluginFrameSurface }

// In memory only: a paired server's page is never written to, or read from, this machine's disk.
const documentsByFrameKey = new Map<string, Map<string, Document>>()

/** Its own partition per server and plugin, apart from this Orca's copy of the same plugin. */
export function pairedFrameKey(environmentId: string, pluginKey: string): string {
  return pluginFrameKey(`paired-server\0${environmentId}\0${pluginKey}`)
}

export function isPairedFrameKey(frameKey: string): boolean {
  return documentsByFrameKey.has(frameKey)
}

/** Keeps the page for its guest to load and names its URL, which changes only with the page. */
export function publishPairedFrame(source: PluginPairedFrameSource): {
  frameKey: string
  url: string
} {
  const frameKey = pairedFrameKey(source.environmentId, source.pluginKey)
  const path = `${source.surface}-${source.contributionId}.html`
  const documents = documentsByFrameKey.get(frameKey) ?? new Map<string, Document>()
  documentsByFrameKey.set(frameKey, documents)
  const name = source.serverName.replace(/[^\p{L}\p{N} .@_-]/gu, '')
  // Why in the page: a panel may word things by the server it runs on before its worker answers.
  const html = `<meta name="orca-server" content="${name}">\n${source.html}`
  documents.set(path, { html, surface: source.surface })
  const revision = createHash('sha256').update(html).digest('hex').slice(0, 16)
  return { frameKey, url: `${pluginFrameUrl(frameKey, path)}?rev=${revision}` }
}

/** Serves only the published pages of one server's plugin; every other path is 404. */
export function createPairedFrameRequestHandler(
  frameKey: string,
  currentTheme: () => PluginFrameTheme | null
): (request: Request) => Promise<Response> {
  return async (request) => {
    const target = parsePluginFrameUrl(request.url)
    const document =
      request.method === 'GET' && target?.frameKey === frameKey && target.segments.length === 1
        ? documentsByFrameKey.get(frameKey)?.get(target.segments[0] ?? '')
        : undefined
    return document
      ? bufferedResponse(
          request,
          HTML_CONTENT_TYPE,
          Buffer.from(
            buildPluginGuestShellHtml(document.html, document.surface, { theme: currentTheme() }),
            'utf8'
          )
        )
      : notFound()
  }
}
