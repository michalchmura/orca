import {
  PLUGIN_VIEW_NOT_SHOWN_CODE,
  type PluginViewCapture,
  type PluginViewReply,
  type PluginViewRequest
} from '#shared/plugins/view/plugin-view-protocol'
import { useAppStore } from '@/store/index'
import { selectOpenPluginPage } from '@/store/open-plugin-page'
import { openPluginPage } from './plugin-pages'

type CapturePanel = (
  requestId: string,
  tabKey: string,
  capture: PluginViewCapture
) => Promise<PluginViewReply>

const NOT_SHOWN_MESSAGE =
  'Orca is not showing this page; show it with `orca plugin open`, then run this again'

/** `orca plugin open` / `shot` of a plugin's page. */
export async function openPluginPageView(
  { requestId, capture }: Extract<PluginViewRequest, { kind: 'open-panel' }>,
  tabKey: string,
  capturePanel: CapturePanel
): Promise<PluginViewReply> {
  const shown = selectOpenPluginPage(useAppStore.getState())?.tabKey === tabKey
  if (capture) {
    // A capture never changes the view: a person may be working in it, or have unsaved settings.
    return shown
      ? capturePanel(requestId, tabKey, capture)
      : { requestId, ok: false, code: PLUGIN_VIEW_NOT_SHOWN_CODE, message: NOT_SHOWN_MESSAGE }
  }
  return shown || (await openPluginPage(tabKey))
    ? { requestId, ok: true }
    : {
        requestId,
        ok: false,
        code: 'page_not_opened',
        message: 'The page did not open, because Settings stayed open.'
      }
}
