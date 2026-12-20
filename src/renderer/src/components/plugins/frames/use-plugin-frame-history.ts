import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { FRAME_EVENTS } from '../../../../../shared/plugins/frames/plugin-frame-bridge'
import { createPanelMessageBudget } from '../../../../../shared/plugins/frames/plugin-panel-message-budget'
import {
  pluginEvent,
  type PluginErrorCode,
  type PluginHostCallOutcome
} from '../../../../../shared/plugins/frames/plugin-protocol'
import {
  PLUGIN_HISTORY_PUSH_LIMIT,
  pluginHistoryStepSchema,
  type PluginHistoryStep
} from '../../../../../shared/plugins/workers/plugin-host-api-history'
import {
  publishViewPlace,
  registerViewPlace,
  takePendingViewPlace
} from '@/store/navigation/view-places'
import { captureShownScreen, updateShownStep } from '@/store/slices/ui/workspace-navigation-history'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { pluginFrameWindowOf, type PluginFrameElement } from './plugin-frame-element'
import { useFocusedPairedFrameTarget } from './use-paired-frame'

const OK: PluginHostCallOutcome = { ok: true, value: { ok: true } }

const refuse = (
  code: PluginErrorCode,
  error: string,
  retryAfterMs?: number
): PluginHostCallOutcome => ({
  ok: false,
  code,
  error,
  ...(retryAfterMs === undefined ? {} : { retryAfterMs })
})

const toPlace = (step: PluginHistoryStep | null): string | null => step && JSON.stringify(step)

function readStep(place: string | null): PluginHistoryStep | null {
  try {
    return pluginHistoryStepSchema.safeParse(JSON.parse(place ?? 'null')).data ?? null
  } catch {
    return null
  }
}

/**
 * One plugin page's or panel's own Back/Forward steps. The step lives as long as its frame, so a
 * page opened afresh starts at its first view unless Back, Forward or a restart opened it.
 */
export function usePluginFrameHistory({
  tabKey,
  visible,
  frameRef
}: {
  tabKey: string
  visible: boolean
  frameRef: RefObject<PluginFrameElement | null>
}): (method: string, params: unknown) => PluginHostCallOutcome {
  const activeView = useAppStoreKey('activeView')
  // Another server's copy of the plugin is another page.
  const source = `frame:${tabKey}|${useFocusedPairedFrameTarget()?.environmentId ?? ''}`
  const slot = visible ? `${activeView}:${source}` : null
  const slotRef = useRef(slot)
  const stepRef = useRef<PluginHistoryStep | null>(null)
  const sourceRef = useRef(source)
  const [pushBudget] = useState(() =>
    createPanelMessageBudget({ maxBytes: 1, ...PLUGIN_HISTORY_PUSH_LIMIT })
  )

  const show = useCallback(
    (place: string | null): void => {
      stepRef.current = readStep(place)
      if (slotRef.current) {
        publishViewPlace(slotRef.current, toPlace(stepRef.current))
      }
      // A page still loading misses this and asks with `history.read` instead.
      pluginFrameWindowOf(frameRef.current)?.postMessage(
        pluginEvent(FRAME_EVENTS.historyRestore, { step: stepRef.current }),
        '*'
      )
    },
    [frameRef]
  )

  useLayoutEffect(() => {
    if (sourceRef.current !== source) {
      sourceRef.current = source
      stepRef.current = null
    }
    slotRef.current = slot
    return slot ? registerViewPlace(slot, show) : undefined
  }, [show, slot, source])
  useEffect(() => {
    if (!slot) {
      return
    }
    const wanted = takePendingViewPlace(slot)
    if (wanted === undefined) {
      publishViewPlace(slot, toPlace(stepRef.current))
    } else {
      show(wanted)
    }
  }, [show, slot])

  return useCallback(
    (method, params) => {
      if (method === 'history.read') {
        return { ok: true, value: { step: stepRef.current } }
      }
      const parsed = pluginHistoryStepSchema.safeParse(params)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        return refuse(
          'invalid_params',
          `${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid params'}`
        )
      }
      if (!slotRef.current) {
        return refuse('unavailable', 'the page is hidden')
      }
      const adds =
        method === 'history.push' &&
        JSON.stringify(parsed.data.state) !== JSON.stringify(stepRef.current?.state)
      const now = Date.now()
      if (adds && pushBudget.admit(now, 0)) {
        return refuse('rate_limited', 'too many history steps', pushBudget.retryAfterMs?.(now))
      }
      captureShownScreen()
      stepRef.current = parsed.data
      publishViewPlace(slotRef.current, toPlace(parsed.data))
      if (adds) {
        captureShownScreen()
      } else {
        updateShownStep()
      }
      return OK
    },
    [pushBudget]
  )
}
