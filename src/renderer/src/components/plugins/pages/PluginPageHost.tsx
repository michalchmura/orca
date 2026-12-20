import { Suspense, useLayoutEffect, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { usePluginViewCaptureStore } from '@/store/plugins/capture/plugin-view-capture'
import { appStoreActions } from '@/store/actions'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { pluginPageKeepsWorkspaceList } from './plugin-page-presence'
import { useOpenPluginPage } from './plugin-pages'
import { selectPluginsViewRestored } from './use-plugin-page-restoring'

const PluginPage = lazy(() =>
  import('./PluginPage').then((module) => ({ default: module.PluginPage }))
)

/** Tells the layout whether the page in the Plugins view keeps the workspace list beside it. */
function useWorkspaceListBesidePage(tabKey: string | null): void {
  const pluginsViewOpen = useAppStoreFields(
    ['activeView', 'worktreeNavHistory', 'worktreeNavHistoryIndex'],
    selectPluginsViewRestored
  )
  // null while another view is open, and at startup: what was saved still holds.
  const keeps = usePluginPanelsStore((state) =>
    pluginsViewOpen ? pluginPageKeepsWorkspaceList(tabKey, state) : null
  )
  // Why layout: the list changes in the frame that shows the page.
  useLayoutEffect(() => {
    if (keeps !== null) {
      appStoreActions.setPluginPageKeepsWorkspaceList(keeps)
    }
  }, [keeps])
}

/**
 * The open plugin page. Mounted beside the views, not inside the Plugins view, so a page that asked
 * to be kept (`whenHidden: "keep"`) survives a visit to a workspace, as a kept panel does.
 */
export function PluginPageHost(): React.JSX.Element | null {
  const t = useTranslate()
  // With plugins turned off it is still drawn once, to go back to the view before it.
  const shown = useOpenPluginPage()
  useWorkspaceListBesidePage(shown?.tabKey ?? null)
  // `orca plugin shot --width` sizes the page for one capture.
  const captureWidth = usePluginViewCaptureStore((state) => state.panelWidth)
  // The last page, since its frame may stay loaded while another view is open.
  const [last, setLast] = useState(shown)
  if (shown !== null && last !== shown) {
    setLast(shown)
  }
  const page = shown ?? last
  if (!page) {
    return null
  }
  return (
    // Around the error boundary too, so a hidden page's error never shows beside a workspace.
    <div
      inert={shown === null}
      data-plugin-page-host={shown?.tabKey}
      className={cn('min-h-0 min-w-0 flex-1 flex-col', shown === null ? 'hidden' : 'flex')}
      style={captureWidth === null ? undefined : { flexShrink: 0, width: captureWidth }}
    >
      <Suspense fallback={null}>
        <RecoverableRenderErrorBoundary
          boundaryId="page.plugin-page"
          surface="page"
          resetKey={shown?.tabKey ?? ''}
          title={t('auto.App.b7a714db1e', 'This page hit an error.')}
          description={t(
            'auto.App.03a14f6b5b',
            'Retry the page or navigate to another Orca surface.'
          )}
        >
          <PluginPage page={page} shown={shown !== null} />
        </RecoverableRenderErrorBoundary>
      </Suspense>
    </div>
  )
}
