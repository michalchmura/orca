import { Check, Circle, X } from 'lucide-react'
import type { Forge } from '@/components/forge-state/forge-state-presentation'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'
import { getProviderChecksOutcome } from '../../../../../../shared/source-control/checks/provider-check-summary'

type PeekChecksOutcome = 'success' | 'failure' | 'pending' | 'cancelled'

const PR_CHECKS_DOT_TONE: Record<PeekChecksOutcome, string> = {
  success: 'bg-emerald-500 dark:bg-emerald-400',
  failure: 'bg-rose-500 dark:bg-rose-400',
  pending: 'bg-amber-500 dark:bg-amber-400',
  cancelled: 'bg-muted-foreground'
}

// Its own glyphs, so a passing check can never be read as the pull request's state.
const GLYPHS = { success: Check, failure: X, pending: Circle, cancelled: X } as const
const GLYPH_TONES: Record<Forge, Record<PeekChecksOutcome, string>> = {
  github: {
    success: 'text-(--forge-github-open)',
    failure: 'text-(--forge-github-closed)',
    pending: 'fill-current text-(--forge-github-pending)',
    cancelled: 'text-(--forge-github-neutral)'
  },
  gitlab: {
    success: 'text-(--forge-gitlab-success)',
    failure: 'text-(--forge-gitlab-danger)',
    pending: 'fill-current text-(--forge-gitlab-warning)',
    cancelled: 'text-(--forge-unknown)'
  }
}

function getChecksStatusLabel(outcome: PeekChecksOutcome, t: Translate): string {
  switch (outcome) {
    case 'success':
      return t('browser.newTab.checks.passing', 'Checks passing')
    case 'failure':
      return t('browser.newTab.checks.failing', 'Checks failing')
    case 'pending':
      return t('browser.newTab.checks.pending', 'Checks pending')
    case 'cancelled':
      return t('browser.newTab.checks.canceled', 'Checks canceled')
  }
}

export function NativeChatGitHubPeekChecksStatus({
  item,
  glyph
}: {
  item: GitHubWorkItem
  /** Draws one small mark in this forge's colors, for a place with no room for the count. */
  glyph?: Forge
}): React.JSX.Element | null {
  const t = useTranslate()
  if (item.type !== 'pr' || (item.state !== 'open' && item.state !== 'draft')) {
    return null
  }
  const outcome = getProviderChecksOutcome(item.checksSummary, item.checksStatus)
  if (
    outcome !== 'success' &&
    outcome !== 'failure' &&
    outcome !== 'pending' &&
    outcome !== 'cancelled'
  ) {
    return null
  }
  const summary =
    item.checksSummary &&
    item.checksSummary.total > 0 &&
    item.checksSummary.scope !== 'pipeline' &&
    (item.checksStatus === undefined || item.checksSummary.state === item.checksStatus)
      ? item.checksSummary
      : undefined
  const compactText = summary ? `${summary.passed}/${summary.total}` : 'CI'
  const statusLabel = getChecksStatusLabel(outcome, t)
  const accessibleLabel = summary ? `${statusLabel} (${compactText})` : statusLabel
  if (glyph) {
    const Glyph = GLYPHS[outcome]
    return (
      <Glyph
        role="img"
        aria-label={accessibleLabel}
        aria-hidden={undefined}
        strokeWidth={3}
        className={cn(
          'inline shrink-0 align-[-0.05em]',
          outcome === 'pending' ? 'size-[0.5em]' : 'size-[0.8em]',
          GLYPH_TONES[glyph][outcome]
        )}
      />
    )
  }
  return (
    <span
      role="img"
      title={accessibleLabel}
      aria-label={accessibleLabel}
      className="inline-flex max-w-full items-center gap-1.5 text-2xs font-medium text-muted-foreground tabular-nums"
    >
      <span
        className={`inline-block size-2 shrink-0 rounded-full ${PR_CHECKS_DOT_TONE[outcome]}`}
        aria-hidden
      />
      <span aria-hidden>{compactText}</span>
    </span>
  )
}
