import { pluginBadgeText } from '../../../../shared/plugins/contributions/plugin-badge-counts'

/** A count on the corner of a rail icon; the button's label says it to screen readers. */
export function AppRailCountBadge({ count }: { count: number }): React.JSX.Element | null {
  return count > 0 ? (
    <span
      aria-hidden
      data-app-rail-count
      className="pointer-events-none absolute -top-1 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-agent-question px-1 text-3xs font-semibold leading-none text-white tabular-nums ring-2 ring-worktree-sidebar"
    >
      {pluginBadgeText(count)}
    </span>
  ) : null
}
