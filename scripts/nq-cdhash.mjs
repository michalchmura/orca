#!/usr/bin/env node
// Prints the full SHA-256 cdhash of each architecture of a Mach-O file, as `<arch> <sha256>`, the way
// `codesign -dvvvvv` reports CandidateCDHashFull. Runs anywhere, so the release workflow can compute
// what it vouches for from the published zip itself instead of trusting the build job.
//   node nq-cdhash.mjs <Mach-O file>
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const CPU = { 0x01000007: 'x86_64', 0x0100000c: 'arm64' }
const SHA256 = 2

/** Mach-O bytes -> [{ arch, cdhash }]; throws on anything it does not understand. */
export function cdhashes(file) {
  const magic = file.readUInt32BE(0)
  if (magic === 0xcafebabe) {
    const count = file.readUInt32BE(4)
    if (count < 1 || count > 8) throw new Error('bad universal header')
    return Array.from({ length: count }, (_, i) => {
      const at = 8 + i * 20
      const offset = file.readUInt32BE(at + 8)
      return thin(file.subarray(offset, offset + file.readUInt32BE(at + 12)))
    })
  }
  return [thin(file)]
}

function thin(file) {
  if (file.readUInt32LE(0) !== 0xfeedfacf) throw new Error('not a 64-bit Mach-O')
  const arch = CPU[file.readUInt32LE(4)]
  if (!arch) throw new Error(`unknown CPU type ${file.readUInt32LE(4)}`)
  const commands = file.readUInt32LE(16)
  let at = 32
  for (let i = 0; i < commands; i++) {
    const command = file.readUInt32LE(at)
    if (command === 0x1d) return { arch, cdhash: codeDirectoryHash(file, file.readUInt32LE(at + 8), file.readUInt32LE(at + 12)) }
    at += file.readUInt32LE(at + 4)
  }
  throw new Error(`${arch}: no code signature`)
}

function codeDirectoryHash(file, offset, size) {
  const blob = file.subarray(offset, offset + size)
  if (blob.readUInt32BE(0) !== 0xfade0cc0) throw new Error('no signature superblob')
  const count = blob.readUInt32BE(8)
  for (let i = 0; i < count; i++) {
    const type = blob.readUInt32BE(12 + i * 8)
    const at = blob.readUInt32BE(16 + i * 8)
    // The primary CodeDirectory and its alternates; the one hashed with SHA-256 is the cdhash.
    if (type !== 0 && (type < 0x1000 || type > 0x1004)) continue
    if (blob.readUInt32BE(at) !== 0xfade0c02) throw new Error('bad CodeDirectory')
    const directory = blob.subarray(at, at + blob.readUInt32BE(at + 4))
    if (directory[37] === SHA256) return createHash('sha256').update(directory).digest('hex')
  }
  throw new Error('no SHA-256 CodeDirectory')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const { arch, cdhash } of cdhashes(readFileSync(process.argv[2]))) console.log(`${arch} ${cdhash}`)
}
