// electron-builder config for the fork's Mac app: upstream's config, ad-hoc signed, zip only, no
// publish target. Run from the patched upstream checkout:
//   pnpm exec electron-builder --config <this file> --mac zip --arm64 --publish never
const { resolve } = require('node:path')

// These switch upstream's config to its Developer ID, notarization and release repos.
for (const name of ['ORCA_MAC_RELEASE', 'ORCA_MAC_HOURLY', 'ORCA_MAC_ADHOC', 'CSC_LINK', 'CSC_NAME']) {
  if (process.env[name]) throw new Error(`${name} must not be set for an nq build`)
}
// Upstream's template check wants its eight server targets; this build ships three. Give the check
// our list before upstream's config takes its copy of the function, so it still verifies each one.
const TEMPLATE_TARGETS = ['linux-x64-glibc', 'linux-arm64-glibc', `darwin-${process.arch}`]
const template = require(
  resolve(process.cwd(), 'config/scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs')
)
const verifyTemplate = template.verifyPackagedOrcadTemplate
template.verifyPackagedOrcadTemplate = (resourcesDir) => verifyTemplate(resourcesDir, TEMPLATE_TARGETS)

const upstream = require(resolve(process.cwd(), 'config/electron-builder.config.cjs'))
if (upstream.appId !== 'com.stablyai.orca' || upstream.productName !== 'Orca') {
  throw new Error('Upstream changed its app id or name; the fork shares its data and keychain item by both')
}

const { version } = require(resolve(process.cwd(), 'package.json'))
if (!/\+nq\.\d+$/.test(version)) {
  throw new Error(`package.json version ${version} has no +nq.<n> stamp; the app would not be recognisable as the fork`)
}

module.exports = {
  ...upstream,
  // electron-builder drops build metadata from package.json's version; a version set here stays
  // whole in Info.plist, the app and its CLI.
  extraMetadata: { ...upstream.extraMetadata, version },
  // No app-update.yml: nothing in the app may point at upstream's release feed.
  publish: null,
  mac: {
    ...upstream.mac,
    // Ad hoc. A Developer ID build would drop this line and set hardenedRuntime and notarize.
    identity: '-',
    // Not rebuilt and not signed again: macOS remembers the key helper by its exact bytes.
    signIgnore: [...upstream.mac.signIgnore, '/Contents/Resources/orca-nq-key-helper$'],
    extraResources: [
      ...upstream.mac.extraResources,
      { from: resolve(__dirname, '../key-helper/dist/orca-nq-key-helper'), to: 'orca-nq-key-helper' }
    ],
    artifactName: 'orca-nq-macos-${arch}.${ext}'
  }
}
