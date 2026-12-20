import type { UISlice } from '@/store/slices/ui/ui-slice-contract'

export function shouldShowWorktreeHistoryControls(activeView: UISlice['activeView']): boolean {
  return (
    activeView === 'terminal' ||
    activeView === 'tasks' ||
    activeView === 'automations' ||
    activeView === 'artifacts' ||
    activeView === 'skills'
  )
}

/** Back/forward work on every page, also those without the arrows; not while Bot templates is open over one. */
export function canNavigateWorktreeHistory(state: Pick<UISlice, 'activeModal'>): boolean {
  return state.activeModal !== 'bot-templates'
}
