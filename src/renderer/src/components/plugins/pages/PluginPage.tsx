import { useEffect, useLayoutEffect } from 'react'
import { useMobilePageEscape } from '@/components/mobile/use-mobile-page-escape'
import { RailPage } from '@/components/rail-page/RailPage'
import { RailPageHeader, RailPageMoreMenu } from '@/components/rail-page/RailPageHeader'
import { RetainedPluginPanels } from '@/components/right-sidebar/plugin-panels/RetainedPluginPanels'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { usePluginListDerived } from '@/store/plugins/catalog/plugin-contribution-catalog'
import type { WorktreeNavHistoryPluginPageEntry } from '@/store/slices/ui/workspace-navigation-history'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { isOrcaRailName } from './orca-rail-names'
import { usePluginPageGone } from './plugin-page-presence'
import { collectPluginPages, isPluginPageHidden, setPluginPageHidden } from './plugin-pages'

/** One plugin's full-width page: Orca's page header over the panel's own isolated frame. */
export function PluginPage({
  page,
  shown
}: {
  page: WorktreeNavHistoryPluginPageEntry
  /** False while another view is open: a page that asked for it stays loaded. */
  shown: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { tabKey } = page
  // The visit keeps the names it opened with; a reload can rename the panel.
  const live = usePluginListDerived(collectPluginPages).find((entry) => entry.tabKey === tabKey)
  const { title, pluginName } = live ?? page
  // In the heading, since the muted text beside it is hidden in a narrow window.
  const heading = live && isOrcaRailName(title, t) ? `${title} (${live.pluginKey})` : title
  const hidden = useAppStoreKey('activityBarHidden', (ids) => isPluginPageHidden(ids, tabKey))
  const { closePluginsPage, openPluginsPage } = appStoreActions
  useMobilePageEscape(shown ? closePluginsPage : null)
  const gone = usePluginPageGone(shown ? tabKey : null)
  // Why layout: the view before it paints instead of one empty frame.
  useLayoutEffect(() => {
    if (gone) {
      closePluginsPage()
    }
  }, [closePluginsPage, gone])
  useEffect(() => {
    // Back and Forward keep focus while their arrow still works; every other way in moves it to the page.
    // So does a page that `orca plugin open --focus` already gave the keyboard.
    const keepsFocus = '.sidebar-toggle:enabled, [data-plugin-page-host] webview'
    if (shown && !document.activeElement?.matches(keepsFocus)) {
      document.querySelector<HTMLElement>('[data-plugin-page-title]')?.focus()
    }
  }, [shown, tabKey])
  return (
    <RailPage as="main" aria-label={heading}>
      <RailPageHeader
        title={heading}
        headingProps={{ tabIndex: -1, 'data-plugin-page-title': '' }}
        meta={pluginName === title ? undefined : pluginName}
        close={{
          label: t('auto.components.plugins.PluginsPage.close', 'Close plugins'),
          // No "Esc": a page with its own HTML keeps that key while it has focus.
          tooltip: t('common.close', 'Close'),
          onClose: closePluginsPage
        }}
        actions={
          <RailPageMoreMenu>
            <DropdownMenuItem onSelect={() => setPluginPageHidden(tabKey, !hidden)}>
              {hidden
                ? t('activityBar.show', 'Show {{name}}', { name: title })
                : t('activityBar.hide', 'Hide')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openPluginsPage()}>
              {t('auto.components.settings.PluginsSettingsSection.title', 'Plugins')}
            </DropdownMenuItem>
          </RailPageMoreMenu>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <RetainedPluginPanels shownTabKey={shown && !gone ? tabKey : null} page />
      </div>
    </RailPage>
  )
}
