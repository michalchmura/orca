import { workspaceHistoryEntryMatches } from '@/store/slices/ui/workspace-navigation-workspace-entry'
import { toast } from 'sonner'
import { botErrorText } from '@/components/bots/core/bot-presentation'
import { translate } from '@/i18n/i18n'
import {
  botThreadOpenRevision,
  cancelPendingBotThreadOpen
} from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import { watchChatOpenIntent } from '@/lib/agent-session/open/chat-open-intent'
import { BotGroupRoomUnavailableError, openBotGroupRoom } from '@/lib/bot-group-catalog'
import { readBotGroupsOnHost } from '@/lib/bot-group-catalog-snapshot'
import { refreshBotHostGroups } from '@/lib/bot-group-list'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { lastShownThread } from '@/lib/bot-group-room-tab'
import { waitForWorkspaceSessionReady } from '@/lib/workspace/activation/worktree-agent-activation-gate'
import { runFromOwnerRouting } from '@/lib/workspace/ownership/route-bot-open'
import { teammateViewRevision } from '@/runtime/teammate-view/teammate-view-owner'
import { useAppStore } from '@/store/index'
import {
  getHistoryEntryKey,
  historyEntryWorkspaceId
} from '@/store/slices/ui/workspace-navigation-history'
import type { AppState } from '@/store/types'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { findBotGroupRoom } from '../../../../shared/bots/groups/bot-group'
import type { BotOpenRequest } from '../../../../shared/window-ownership/bot-open-request'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

/** The workspace or start page in front; null for a page, which `activeView` names. */
function shownInFront(state: AppState): string | null {
  const front = state.worktreeNavHistory[state.worktreeNavHistoryIndex]
  return typeof front === 'object' && front.kind === 'start-page'
    ? getHistoryEntryKey(front)
    : historyEntryWorkspaceId(front)
}

/** Opens the group room another window routed here, or with none named the one this window last showed,
 *  never sending it back; false when something newer came first. */
export async function openRoutedGroupRoom(
  request: BotOpenRequest,
  roomId: string | undefined,
  signal?: AbortSignal
): Promise<boolean> {
  cancelPendingBotThreadOpen()
  const links = botThreadOpenRevision()
  // Entering or leaving a teammate's workspace records no visit, and no restore does either.
  const views = teammateViewRevision()
  // A window main just opened takes this at boot: watch only afterwards, so its session restore is no navigation.
  // A workspace the person picks during that wait keeps them there; the restore records no visit.
  let movedOn = false
  let previous = useAppStore.getState()
  const stopWatching = subscribeAppStoreKeys(
    ['worktreeNavHistory', 'worktreeNavHistoryIndex', 'startupSessionHydrated'],
    () => {
      const state = useAppStore.getState()
      // The saved history and the settled screen replace the front entry: only another workspace or page is a visit.
      const front = shownInFront(state)
      movedOn ||=
        previous.startupSessionHydrated &&
        (front === null
          ? state.activeView !== previous.activeView
          : !workspaceHistoryEntryMatches(
              state,
              state.worktreeNavHistory[state.worktreeNavHistoryIndex],
              request.homeWorkspaceKey,
              request.hostId
            ) && front !== shownInFront(previous))
      previous = state
    }
  )
  const ready = await waitForWorkspaceSessionReady()
  stopWatching()
  // A page records its visit before it shows.
  movedOn ||=
    previous.startupSessionHydrated && useAppStore.getState().activeView !== previous.activeView
  if (
    signal?.aborted ||
    movedOn ||
    teammateViewRevision() !== views ||
    botThreadOpenRevision() !== links
  ) {
    return false
  }
  const intent = watchChatOpenIntent()
  try {
    const find = () => {
      const groups = readBotGroupsOnHost(request.hostId) ?? []
      const room = findBotGroupRoom(groups, roomId ?? request.botId)
      const last =
        room && roomId === undefined && lastShownThread(useAppStore.getState(), room.group)
      return last ? { group: room.group, threadId: last.threadId } : room
    }
    if (ready && !find()) {
      await refreshBotHostGroups(request.hostId)
    }
    const room = find()
    if (signal?.aborted || intent.moved()) {
      return false
    }
    if (
      !ready ||
      !room ||
      room.group.id !== request.botId ||
      folderWorkspaceKey(room.group.folderWorkspaceId) !== request.homeWorkspaceKey
    ) {
      throw new Error(translate('bots.errors.generic', 'Something went wrong. Try again.'))
    }
    const label = botGroupRoomLabel(room.group, room.threadId)
    const current = () => !intent.moved()
    return await runFromOwnerRouting(() =>
      openBotGroupRoom(room.group, room.threadId ?? room.group.id, label, current, signal)
    )
  } finally {
    intent.stop()
  }
}

/** The same open for a person in the sending window, which only learns that main delivered it. */
export async function showRoutedGroupRoom(request: BotOpenRequest, roomId?: string): Promise<void> {
  try {
    await openRoutedGroupRoom(request, roomId)
  } catch (error) {
    if (!(error instanceof BotGroupRoomUnavailableError && error.userNotified)) {
      toast.error(botErrorText(error))
    }
  }
}
