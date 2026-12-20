import { expect, it } from 'vitest'
import { botItemReferenceEvent, botItemReferenceNumber } from '../../bots/items/bot-item-references'
import { parseOrcaReference, splitOrcaReferences } from './orca-reference-links'

const SESSION = 'orca_session_id:188b6b69-0000-4000-8000-000000000001'

it('reads agents, bots and bot items, and nothing else', () => {
  expect(parseOrcaReference(SESSION)).toEqual({
    kind: 'agent',
    address: SESSION,
    sessionId: '188b6b69-0000-4000-8000-000000000001'
  })
  expect(parseOrcaReference('dispatch:ctx_0a1b2c')).toEqual({
    kind: 'agent',
    address: 'dispatch:ctx_0a1b2c',
    sessionId: null
  })
  expect(parseOrcaReference('orca://bot/pip')).toEqual({
    kind: 'bot',
    botId: 'pip',
    url: 'orca://bot/pip'
  })
  expect(parseOrcaReference('orca://bot/pip?botItem=12')).toEqual({
    kind: 'bot-item',
    botId: 'pip',
    number: 12
  })
  for (const other of [
    'https://example.com',
    'orca://pair?code=secret',
    'orca://bot/access-request?t=secret',
    'orca://bot/pip?botItem=0',
    'orca_session_id:../../etc',
    'dispatch:ctx_1/../x',
    'javascript:alert(1)'
  ]) {
    expect(parseOrcaReference(other)).toBeNull()
  }
})

it('keeps a message id exactly as written, escapes included', () => {
  const id = 'claude:188b6b69-0000-4000-8000-000000000001:block%3Amsg_x%3A0'
  expect(parseOrcaReference(`chat:188b6b69-0000-4000-8000-000000000001#${id}`)).toEqual({
    kind: 'agent',
    address: SESSION,
    sessionId: '188b6b69-0000-4000-8000-000000000001',
    messageId: id
  })
  expect(parseOrcaReference('chat:188b6b69-0000-4000-8000-000000000001')).toEqual({
    kind: 'agent',
    address: SESSION,
    sessionId: '188b6b69-0000-4000-8000-000000000001'
  })
  expect(parseOrcaReference('chat:188b6b69-0000-4000-8000-000000000001#')).toBeNull()
})

it('reads an item link with and without a comment', () => {
  expect([botItemReferenceNumber('item:100'), botItemReferenceEvent('item:100')]).toEqual([
    100,
    null
  ])
  expect([
    botItemReferenceNumber('item:100#e1503'),
    botItemReferenceEvent('item:100#e1503')
  ]).toEqual([100, 'e1503'])
  expect(botItemReferenceNumber('item:100#x')).toBeNull()
})

it('keeps every character of the text it splits', () => {
  const text = `Ask ${SESSION}, then dispatch:ctx_0a1b2c. See (orca://bot/pip?botItem=12)!`
  const parts = splitOrcaReferences(text)
  expect(parts?.map((part) => part.text).join('')).toBe(text)
  expect(parts?.filter((part) => part.reference).map((part) => part.text)).toEqual([
    SESSION,
    'dispatch:ctx_0a1b2c',
    'orca://bot/pip?botItem=12'
  ])
  expect(splitOrcaReferences(`x-${SESSION} /dispatch:ctx_1 orca://pair?code=secret`)).toBeNull()
  // Never a shorter address cut from a longer token.
  expect(splitOrcaReferences(`dispatch:ctx_1/../x dispatch:ctx_1_suffix ${SESSION}/x`)).toBeNull()
})
