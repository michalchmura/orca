// The key helper in git must be the one Orca pins, or Orca refuses it and macOS asks after updates.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { cdhashes } from './nq-cdhash.mjs'

const root = new URL('..', import.meta.url)
const patch = readdirSync(new URL('patches/mac/', root)).find((name) => name.endsWith('key-helper.patch'))

test('the committed key helper is the one the Orca patch pins, for both architectures', () => {
  const pins = [...readFileSync(new URL(`patches/mac/${patch}`, root), 'utf8').matchAll(/^\+ {2}'([0-9a-f]{40})',?$/gm)].map((m) => m[1])
  const found = cdhashes(readFileSync(new URL('key-helper/dist/orca-nq-key-helper', root)))
  assert.deepEqual(found.map((f) => f.arch).sort(), ['arm64', 'x86_64'])
  assert.deepEqual(found.map((f) => f.cdhash.slice(0, 40)).sort(), pins.sort())
})

test('a file that is not signed Mach-O is refused, not hashed', () => {
  assert.throws(() => cdhashes(Buffer.from('#!/bin/sh\necho hi\n'.padEnd(64))))
})
