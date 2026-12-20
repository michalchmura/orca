import type { Translate } from '@/i18n/use-translate'

/** A rail button's name with its count, in full even where the badge shows 99+. */
export function railCountLabel(label: string, count: number, t: Translate): string {
  return count > 0
    ? `${label}, ${t('appRail.needsAttentionCount', 'needs attention: {{count}}', { count })}`
    : label
}
