// A throwaway stand-in for Sigstore's CA, so tests leave nothing in its public log.
//   throwaway-ca.mjs create <dir>                   root and intermediate, and <dir>/Policy.swift that trusts them
//   throwaway-ca.mjs vouch <dir> <sha256> <out> [name=value ...]   a voucher; name=value changes one field
import { execFileSync } from 'node:child_process'
import { createPrivateKey, sign } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const [mode, dir, digest, out, ...changes] = process.argv.slice(2)
const here = dirname(fileURLToPath(import.meta.url))
const openssl = (...args) => execFileSync('openssl', args, { stdio: ['ignore', 'pipe', 'pipe'] })
const policy = readFileSync(join(here, '../Policy.swift'), 'utf8')
const constant = (name) => new RegExp(`static let ${name} =\\s*"([^"]*)"`).exec(policy)[1]
const b64 = (pem) => readFileSync(pem, 'utf8').replace(/-----[^-]+-----|\s/g, '')
const config = (name, text) => { const path = join(dir, name); writeFileSync(path, text); return path }
const dn = (cn) => `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=${cn}\n`
function ca(name, issuer) {
  const path = (ext) => join(dir, `${name}.${ext}`)
  openssl('ecparam', '-name', 'secp384r1', '-genkey', '-noout', '-out', path('key'))
  openssl('req', '-new', '-key', path('key'), '-config', config(`${name}.cnf`, dn(`nq throwaway ${name}`)), '-out', path('csr'))
  const ext = config(`${name}.ext`, 'basicConstraints=critical,CA:true\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n')
  openssl('x509', '-req', '-in', path('csr'), '-sha384', '-days', '30', '-extfile', ext, '-out', path('pem'), '-set_serial', String(Date.now()),
    ...(issuer ? ['-CA', join(dir, `${issuer}.pem`), '-CAkey', join(dir, `${issuer}.key`)] : ['-signkey', path('key')]))
}
if (mode === 'create') {
  mkdirSync(dir, { recursive: true })
  ca('root'); ca('intermediate', 'root')
  let text = policy
  for (const name of ['root', 'intermediate']) text = text.replace(constant(name), b64(join(dir, `${name}.pem`)))
  writeFileSync(join(dir, 'Policy.swift'), text)
} else {
  const field = Object.fromEntries(changes.map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]))
  const workflow = field.workflow ?? constant('workflow')
  const id = `${dir}/leaf`
  openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${id}.key`)
  openssl('req', '-new', '-key', `${id}.key`, '-subj', '/CN=leaf', '-out', `${id}.csr`)
  const oid = (n, value) => `1.3.6.1.4.1.57264.1.${n}=ASN1:UTF8String:${value}\n`
  const ext = config('leaf.ext', 'keyUsage=critical,digitalSignature\nextendedKeyUsage=codeSigning\nsubjectAltName=critical,URI:' + workflow + '\n' +
    oid(8, field.issuer ?? constant('issuer')) + oid(9, workflow) + oid(11, field.runner ?? constant('runner')) +
    oid(15, field.repository ?? constant('repositoryId')) + oid(18, workflow))
  // Expired already, like every real one by the time a Mac sees it.
  openssl('x509', '-req', '-in', `${id}.csr`, '-sha384', '-set_serial', String(Date.now()), '-extfile', ext, '-out', `${id}.pem`,
    '-CA', join(dir, `${field.ca ?? 'intermediate'}.pem`), '-CAkey', join(dir, `${field.ca ?? 'intermediate'}.key`),
    ...(field.days ? ['-days', field.days] : ['-days', '1']))
  const type = 'application/vnd.in-toto+json'
  const payload = Buffer.from(JSON.stringify({ _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: 'orca-nq-macos-arm64', digest: { sha256: digest } }],
    predicateType: field.predicateType ?? constant('predicateType'), predicate: { version: 'test' } }))
  const encoded = Buffer.concat([Buffer.from(`DSSEv1 ${type.length} ${type} ${payload.length} `), payload])
  const sig = sign('sha256', encoded, createPrivateKey(readFileSync(`${id}.key`)))
  const sent = field.swapPayload ? Buffer.from(payload.toString().replace(digest, field.swapPayload)) : payload
  writeFileSync(out, JSON.stringify({ mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
    verificationMaterial: { certificate: { rawBytes: b64(`${id}.pem`) } },
    dsseEnvelope: { payload: sent.toString('base64'), payloadType: type, signatures: [{ sig: sig.toString('base64') }] } }))
}
