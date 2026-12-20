// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readViewPlaces, showViewPlaces } from '@/store/navigation/view-places'
import { setWorktreeNavScreenHooks } from '@/store/slices/ui/workspace-navigation-history'
import { usePluginFrameHistory } from './use-plugin-frame-history'

const posted = vi.fn<(message: unknown) => void>()
const captured = vi.fn<(asUpdate?: boolean) => void>()
const TAB = 'plugin:acme.fleet/board'
const SLOT = `terminal:frame:${TAB}|`

vi.mock('./use-paired-frame', () => ({ useFocusedPairedFrameTarget: () => null }))
vi.mock('./plugin-frame-element', () => ({
  pluginFrameWindowOf: () => ({ postMessage: posted })
}))

const mount = (visible = true) =>
  renderHook(
    (props: { visible: boolean }) =>
      usePluginFrameHistory({ tabKey: TAB, visible: props.visible, frameRef: { current: null } }),
    { initialProps: { visible } }
  )
const step = (item: number) => ({ state: { item }, title: `Item ${item}` })

beforeEach(() => {
  vi.useFakeTimers()
  setWorktreeNavScreenHooks({ capture: captured, land: () => {}, restore: () => {} })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  posted.mockReset()
  captured.mockReset()
  setWorktreeNavScreenHooks(null)
})

it('adds a step, changes it in place, and hands it back on Back', () => {
  const { result } = mount()
  expect(result.current('history.push', step(84))).toEqual({ ok: true, value: { ok: true } })
  expect(readViewPlaces('terminal')).toEqual({ [SLOT]: JSON.stringify(step(84)) })
  result.current('history.replace', step(85))
  expect(captured.mock.calls.map(([asUpdate]) => asUpdate === true)).toEqual([
    false,
    false,
    false,
    true
  ])
  act(() => showViewPlaces({ [SLOT]: null }))
  expect(posted).toHaveBeenLastCalledWith(
    expect.objectContaining({ event: 'history.restore', payload: { step: null } }),
    '*'
  )
  expect(result.current('history.read', undefined)).toEqual({ ok: true, value: { step: null } })
})

it('gives a page that Back opened its step, and one opened afresh none', () => {
  showViewPlaces({ [SLOT]: JSON.stringify(step(84)) })
  const back = mount()
  expect(back.result.current('history.read', undefined)).toEqual({
    ok: true,
    value: { step: step(84) }
  })
  back.unmount()
  expect(mount().result.current('history.read', undefined)).toEqual({
    ok: true,
    value: { step: null }
  })
})

it('keeps the step of a hidden page but refuses new ones', () => {
  const { result, rerender } = mount()
  result.current('history.push', step(84))
  rerender({ visible: false })
  expect(result.current('history.push', step(85))).toMatchObject({ code: 'unavailable' })
  expect(readViewPlaces('terminal')).toEqual({})
  rerender({ visible: true })
  expect(readViewPlaces('terminal')).toEqual({ [SLOT]: JSON.stringify(step(84)) })
})

it('limits size and pace, and takes a repeated state as no step', () => {
  const { result } = mount()
  const big = { state: 'é'.repeat(1025), title: 'big' }
  expect(result.current('history.push', big)).toMatchObject({ code: 'invalid_params' })
  expect(result.current('history.push', { ...step(1), extra: 1 })).toMatchObject({
    code: 'invalid_params'
  })
  for (let item = 0; item < 10; item++) {
    expect(result.current('history.push', step(item))).toMatchObject({ ok: true })
  }
  expect(result.current('history.push', step(9))).toMatchObject({ ok: true })
  expect(result.current('history.push', step(10))).toMatchObject({
    code: 'rate_limited',
    retryAfterMs: 10_000
  })
  vi.advanceTimersByTime(10_001)
  expect(result.current('history.push', step(10))).toMatchObject({ ok: true })
})
