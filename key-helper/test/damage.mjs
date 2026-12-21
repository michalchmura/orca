// damage.mjs <voucher-test> <voucher> <cdhash>: feeds it damaged certificates, signatures and JSON.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
const [checker, file, cdhash] = process.argv.slice(2)
const text = readFileSync(file, 'utf8')
const good = Buffer.from(JSON.parse(text).verificationMaterial.certificate.rawBytes, 'base64')
// Certificate ::= SEQUENCE { tbsCertificate SEQUENCE (tag, 0x82, two length bytes), ... }
const signedEnd = 4 + 4 + good.readUInt16BE(6)
let crashed = 0, accepted = 0, harmless = 0
const run = (what, body, touchesSigned) => {
  writeFileSync(`${file}.damaged`, body)
  const { status, signal, stdout } = spawnSync(checker, [`${file}.damaged`, cdhash], { encoding: 'utf8' })
  if (status !== 0) { crashed++; console.log(`CRASH ${what}: ${status} ${signal}`) }
  else if (!stdout.startsWith('refused:')) {
    if (touchesSigned) { accepted++; console.log(`ACCEPTED ${what}`) } else { harmless++; console.log(`harmless: ${what} accepted, nothing signed changed`) }
  }
}
const withCertificate = (bytes) => {
  const voucher = JSON.parse(text)
  voucher.verificationMaterial.certificate.rawBytes = bytes.toString('base64')
  return JSON.stringify(voucher)
}
for (let at = 0; at < good.length; at++) {
  for (let bit = 0; bit < 8; bit++) {
    const bytes = Buffer.from(good)
    bytes[at] ^= 1 << bit
    run(`certificate byte ${at} of ${good.length} (signed part ends at ${signedEnd}), bit ${bit}`, withCertificate(bytes), at >= 4 && at < signedEnd)
  }
}
for (let length = 0; length < good.length; length += 7) run(`certificate cut to ${length}`, withCertificate(good.subarray(0, length)), true)
for (let at = 0; at < text.length; at += 37) {
  const bytes = Buffer.from(text)
  bytes[at] ^= 1 << (at % 7)
  // JSON fields nobody reads may change; the envelope and the log entry's signed fields may not.
  const sent = (() => { try { return JSON.parse(bytes) } catch { return null } })()
  const signed = (v) => { const e = v?.verificationMaterial?.tlogEntries?.[0]; return JSON.stringify([v?.dsseEnvelope, e?.canonicalizedBody, e?.integratedTime, e?.logIndex, e?.logId, e?.inclusionPromise]) }
  run(`voucher byte ${at}`, bytes, signed(sent) !== signed(JSON.parse(text)))
}
console.log(`damaged vouchers: ${crashed} crashes, ${accepted} accepted with signed content changed, ${harmless} harmless`)
process.exit(crashed + accepted === 0 ? 0 : 1)
