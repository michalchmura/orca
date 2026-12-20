import { getStateLabel } from '@/components/github/work-item-state-presentation'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { GitHubWorkItem } from '../../../../shared/github/work-items/work-item-types'
import { forgeStatePresentation, type Forge, type ForgeStateItem } from './forge-state-presentation'
import './forge-state.css'

export function ForgeStateIcon({
  forge,
  item,
  className
}: {
  forge: Forge
  item: ForgeStateItem
  className?: string
}): React.JSX.Element {
  const { path, tone } = forgeStatePresentation(forge, item)
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="currentColor"
      className={cn('size-3.5 shrink-0', tone, className)}
    >
      <path fillRule="evenodd" clipRule="evenodd" d={path} />
    </svg>
  )
}

export function ForgeStateBadge({
  forge,
  item
}: {
  forge: Forge
  item: GitHubWorkItem
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span
      className={cn(
        'inline-flex h-4.5 items-center gap-1 rounded-full border border-current/35 px-1.5 text-2xs font-medium',
        forgeStatePresentation(forge, item).tone
      )}
    >
      <ForgeStateIcon forge={forge} item={item} className="size-3" />
      {getStateLabel(item, t)}
    </span>
  )
}
