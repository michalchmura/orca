import type { PluginPairedFrameState } from '../../../../../shared/plugins/frames/plugin-paired-frame'
import { useTranslate, type Translate } from '@/i18n/use-translate'

function noticeText(paired: PluginPairedFrameState, t: Translate): string {
  const { serverName: value0, serverVersion: value1, localVersion: value2 } = paired
  switch (paired.problem) {
    case 'offline':
      return t(
        'auto.components.plugins.PluginPairedFrameNotice.offline',
        'Not connected to {{value0}}. Trying again…',
        { value0 }
      )
    case 'missing':
      return t(
        'auto.components.plugins.PluginPairedFrameNotice.missing',
        '{{value0}} does not have this plugin. Install it there to use it here. Below is the copy on this computer.',
        { value0 }
      )
    case 'off':
      return t(
        'auto.components.plugins.PluginPairedFrameNotice.off',
        'This plugin is turned off or not approved on {{value0}}. Below is the copy on this computer.',
        { value0 }
      )
    case 'outdated':
      return t(
        'auto.components.plugins.PluginPairedFrameNotice.outdated',
        '{{value0}} has an older version of this plugin that cannot be shown here. Update it there. Below is the copy on this computer.',
        { value0 }
      )
    case 'unsupported':
      return t(
        'auto.components.plugins.PluginPairedFrameNotice.unsupported',
        'The Orca on {{value0}} cannot show its plugins here. Update Orca there. Below is the copy on this computer.',
        { value0 }
      )
    case undefined:
      return value1 && value2 && value1 !== value2
        ? t(
            'auto.components.plugins.PluginPairedFrameNotice.versions',
            'Running on {{value0}}, version {{value1}}. This computer has {{value2}}.',
            { value0, value1, value2 }
          )
        : t('auto.components.plugins.PluginPairedFrameNotice.running', 'Running on {{value0}}', {
            value0
          })
  }
}

/** Drawn by Orca above a frame a paired server supplies, or above this computer's copy with the
 *  reason the server's is not shown. The plugin cannot change it. */
export function PluginPairedFrameNotice({
  paired
}: {
  paired: PluginPairedFrameState
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="status"
      data-paired-frame={paired.problem ?? 'running'}
      className="shrink-0 border-b border-border px-3 py-1.5 text-xs break-words text-muted-foreground"
    >
      {noticeText(paired, t)}
    </div>
  )
}
