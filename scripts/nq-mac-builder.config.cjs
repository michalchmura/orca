// electron-builder config for the fork's Mac app: upstream's config, ad-hoc signed, zip only, no
// publish target. Run from the patched upstream checkout:
//   pnpm exec electron-builder --config <this file> --mac zip --arm64 --publish never
const { resolve } = require('node:path')

// These switch upstream's config to its Developer ID, notarization and release repos.
for (const name of ['ORCA_MAC_RELEASE', 'ORCA_MAC_HOURLY', 'ORCA_MAC_ADHOC', 'CSC_LINK', 'CSC_NAME']) {
  if (process.env[name]) throw new Error(`${name} must not be set for an nq build`)
}
const upstream = require(resolve(process.cwd(), 'config/electron-builder.config.cjs'))
if (upstream.appId !== 'com.stablyai.orca' || upstream.productName !== 'Orca') {
  throw new Error('Upstream changed its app id or name; the fork shares its data and keychain item by both')
}

module.exports = {
  ...upstream,
  // No app-update.yml: nothing in the app may point at upstream's release feed.
  publish: null,
  mac: {
    ...upstream.mac,
    // Ad hoc. A Developer ID build would drop this line and set hardenedRuntime and notarize.
    identity: '-',
    artifactName: 'orca-nq-macos-${arch}.${ext}'
  }
}
