import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { PLUGIN_PANEL_ENTRY_MAX_BYTES } from './plugin-frame-entry-limits'
import { isQualifiedPluginKey } from './plugin-tab-key'
import { isPluginWorkspaceRelativePath } from '../workers/plugin-host-api-workspace-methods'
import { pluginPanelPushSchema } from '../workers/plugin-panel-bridge-protocol'

/**
 * A paired server's plugin frame shown in this desktop's window. The page, its worker and every
 * host call stay on the server; the desktop only draws the page in the usual isolated guest and
 * carries its messages over the paired connection. A page opts in with
 * `<meta name="orca-paired-server" content="1">`, since manifests refuse fields an older Orca
 * does not know.
 */

export const PLUGIN_PAIRED_FRAME_OPEN_METHOD = 'plugins.pairedFrame.open'
export const PLUGIN_PAIRED_FRAME_CALL_METHOD = 'plugins.pairedFrame.call'
export const PLUGIN_PAIRED_FRAME_FOCUS_METHOD = 'plugins.pairedFrame.focus'

const OPT_IN = /<meta\s+name="orca-paired-server"\s+content="1"\s*\/?>/i
const OPT_IN_SEARCH_CHARS = 4096

export function offersPairedFrame(html: string): boolean {
  return OPT_IN.test(html.slice(0, OPT_IN_SEARCH_CHARS))
}

const workspaceIdSchema = lazyZodSchema(() => z.string().min(1).max(4096))
const viewerIdSchema = lazyZodSchema(() => z.uuid())

export const PluginPairedFrameOpenParams = lazyZodSchema(() =>
  z.object({
    pluginKey: z.string().refine(isQualifiedPluginKey, 'invalid qualified plugin key'),
    surface: z.enum(['panel', 'editor']),
    contributionId: z.string().min(1).max(256),
    /** The server's workspace the desktop shows; the frame's "focused workspace". */
    workspaceId: workspaceIdSchema.optional()
  })
)

export const PluginPairedFrameCallParams = lazyZodSchema(() =>
  z.object({
    viewerId: viewerIdSchema,
    action: z.string().min(1).max(128),
    params: z.unknown().optional()
  })
)

export const PluginPairedFrameFocusParams = lazyZodSchema(() =>
  z.object({ viewerId: viewerIdSchema, workspaceId: workspaceIdSchema.optional() })
)

/** Server → desktop, on the open stream. */
export const pluginPairedFrameEventSchema = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('ready'),
      viewerId: viewerIdSchema,
      html: z.string().max(PLUGIN_PANEL_ENTRY_MAX_BYTES),
      version: z.string().max(256)
    }),
    z.object({ type: z.literal('refused'), reason: z.enum(['missing', 'off', 'outdated']) }),
    z.object({ type: z.literal('push'), push: pluginPanelPushSchema }),
    z.object({
      type: z.literal('open-file'),
      worktreeId: workspaceIdSchema,
      relativePath: z.string().min(1).max(4096).refine(isPluginWorkspaceRelativePath)
    }),
    z.object({ type: z.literal('focus-terminal'), terminalId: z.string().min(1).max(1024) }),
    z.object({ type: z.literal('end') })
  ])
)
export type PluginPairedFrameEvent = z.infer<typeof pluginPairedFrameEventSchema>

/** Why this desktop does not show the server's frame. All but `offline` show its own instead. */
export type PluginPairedFrameProblem =
  /** The server has no such plugin. */
  | 'missing'
  /** It is installed there but not enabled or approved. */
  | 'off'
  /** Its version there predates paired frames. */
  | 'outdated'
  /** The server's Orca cannot supply frames. */
  | 'unsupported'
  | 'offline'

/** Which paired server's frame a window wants: the one whose workspace it shows. */
export type PluginPairedFrameTarget = { environmentId: string; workspaceId?: string }

/** Attached to a frame entry the desktop asked a server for. */
export type PluginPairedFrameState = {
  serverName: string
  problem?: PluginPairedFrameProblem
  /** The plugin's version on the server, and here, once known. */
  serverVersion?: string
  localVersion?: string
}

/** main → renderer on the frame's push channel; never forwarded to the frame. */
export const pluginPairedFrameControlSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('paired-lost') }),
    z.object({
      kind: z.literal('paired-open-file'),
      environmentId: z.string(),
      worktreeId: z.string(),
      relativePath: z.string()
    }),
    z.object({
      kind: z.literal('paired-focus-terminal'),
      environmentId: z.string(),
      terminalId: z.string()
    })
  ])
)
