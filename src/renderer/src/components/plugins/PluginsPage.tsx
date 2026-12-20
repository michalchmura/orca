import { useAppStoreKey } from '@/store/use-app-store-keys'
import { PluginsSettingsSection } from './list/PluginsSettingsSection'
import { useOpenPluginPage } from './pages/plugin-pages'
import { usePluginPageRestoring } from './pages/use-plugin-page-restoring'
import { appStoreActions } from '@/store/actions'

/** An open plugin page, else the app rail's Plugins page: Settings > Plugins' content in the rail-page frame. */
export default function PluginsPage(): React.JSX.Element | null {
  const settings = useAppStoreKey('settings')
  const updateSettingsOrThrow = appStoreActions.updateSettingsOrThrow
  const closePluginsPage = appStoreActions.closePluginsPage
  const openPage = useOpenPluginPage()
  const restoring = usePluginPageRestoring()
  // PluginPageHost draws a plugin's own page in this view.
  if (!settings || openPage || restoring) {
    return null
  }
  return (
    <PluginsSettingsSection
      mounted
      settings={settings}
      updateSettings={updateSettingsOrThrow}
      railPage={{ onClose: closePluginsPage }}
    />
  )
}
