// A throwaway stand-in for Sigstore's CA and Rekor log, so tests leave nothing in the public log.
//   throwaway-ca.mjs create <dir>                   root and intermediate, and <dir>/Policy.swift that trusts them
//   throwaway-ca.mjs vouch <dir> <sha256> <out> [name=value ...]   a voucher; name=value changes one field
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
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
// logDir=<dir>: the log of another throwaway CA, so a voucher of this CA can reach the chain check.
const logDir = () => changes.find((c) => c.startsWith('logDir='))?.slice(7) ?? dir
function rekorPublic(name) {
  return createPublicKey(readFileSync(join(logDir(), `${name}.key`))).export({ format: 'der', type: 'spki' })
}
if (mode === 'create') {
  mkdirSync(dir, { recursive: true })
  ca('root'); ca('intermediate', 'root')
  for (const name of ['rekor', 'other-rekor']) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    writeFileSync(join(dir, `${name}.key`), privateKey.export({ format: 'pem', type: 'pkcs8' }))
  }
  let text = policy
  for (const name of ['root', 'intermediate']) text = text.replace(constant(name), b64(join(dir, `${name}.pem`)))
  text = text.replace(constant('rekorKey'), rekorPublic('rekor').toString('base64'))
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
  const arch = field.arch ?? 'arm64'
  const payload = Buffer.from(JSON.stringify({ _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: field.subject ?? `orca-nq-macos-${arch}.cdhash`, digest: { sha256: digest } },
      { name: `orca-nq-macos-${arch}.zip`, digest: { sha256: createHash('sha256').update('the zip').digest('hex') } }],
    predicateType: field.predicateType ?? constant('predicateType'), predicate: { version: 'test' } }))
  const encoded = Buffer.concat([Buffer.from(`DSSEv1 ${type.length} ${type} ${payload.length} `), payload])
  const sig = sign('sha256', encoded, createPrivateKey(readFileSync(`${id}.key`)))
  const sent = field.swapPayload ? Buffer.from(payload.toString().replace(digest, field.swapPayload)) : payload
  // What Rekor logs for a DSSE entry, and its signed promise over it.
  const verifierPem = field.verifier === 'other' ? readFileSync(join(dir, 'intermediate.pem')) : readFileSync(`${id}.pem`)
  const body = Buffer.from(JSON.stringify({ apiVersion: '0.0.1', kind: 'dsse', spec: {
    envelopeHash: { algorithm: 'sha256', value: createHash('sha256').update(sent).digest('hex') },
    payloadHash: { algorithm: 'sha256', value: createHash('sha256').update(field.loggedPayload === 'other' ? 'x' : sent).digest('hex') },
    signatures: [{ signature: sig.toString('base64'), verifier: verifierPem.toString('base64') }] } })).toString('base64')
  const logKey = field.rekor ?? 'rekor'
  const logID = createHash('sha256').update(rekorPublic(field.logId ?? logKey)).digest()
  const integratedTime = Math.floor(Date.now() / 1000) + Number(field.integratedOffset ?? 1)
  const logIndex = 4242
  const promise = `{"body":"${body}","integratedTime":${integratedTime},"logID":"${logID.toString('hex')}","logIndex":${logIndex}}`
  const set = sign('sha256', Buffer.from(promise), createPrivateKey(readFileSync(join(logDir(), `${logKey}.key`))))
  const entry = { logIndex: String(logIndex), logId: { keyId: logID.toString('base64') }, kindVersion: { kind: 'dsse', version: '0.0.1' },
    integratedTime: String(field.claimTime ?? integratedTime), inclusionPromise: { signedEntryTimestamp: set.toString('base64') }, canonicalizedBody: body }
  writeFileSync(out, JSON.stringify({ mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
    verificationMaterial: { certificate: { rawBytes: b64(`${id}.pem`) }, tlogEntries: field.tlog === 'none' ? [] : [entry] },
    dsseEnvelope: { payload: sent.toString('base64'), payloadType: type, signatures: [{ sig: sig.toString('base64') }] } }))
}
