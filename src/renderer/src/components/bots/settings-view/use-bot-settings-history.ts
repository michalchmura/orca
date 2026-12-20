import { useViewPlace } from '@/lib/workspace/screen-history/use-view-place'
import {
  BOT_SETTINGS_PAGES,
  mayLeaveBotSettings,
  setBotSettingsPlace,
  type BotSettingsHost,
  type BotSettingsPlace
} from '../../../lib/bots/settings/bot-settings-place'

const ROOT = 'root'

/** A bot's settings and each page in them are Back/Forward steps; leaving a draft still asks first. */
export function useBotSettingsHistory(
  host: BotSettingsHost,
  botKey: string,
  shown: BotSettingsPlace | null
): void {
  // Settings › Bots always shows the view, so only the panel has a closed state.
  const closed = host === 'panel' ? null : ROOT
  useViewPlace('bot-settings', shown ? (shown.page ?? ROOT) : closed, (place) => {
    const page = BOT_SETTINGS_PAGES.find((candidate) => candidate === place) ?? null
    void mayLeaveBotSettings(host).then((leave) => {
      if (leave) {
        setBotSettingsPlace(host, place === null ? null : { botKey, page })
      }
    })
  })
}
