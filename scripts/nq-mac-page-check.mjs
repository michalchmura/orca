// Part of nq-mac-smoke.mjs: installs a sample plugin that declares a page (patch 0008) and opens the
// page from its rail icon and from the command line, in the running app. The patch can still apply
// after an Orca change that breaks this.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const RAIL = '[data-app-rail-item="plugin:local.hello-page/home"]'
const PAGE = '[data-plugin-panel-surface="plugin:local.hello-page/home"] webview'

/** A first start would show onboarding over the rail, so write a profile that is past it. */
export function seedProfile(dataDir) {
  const file = join(dataDir, 'orca-data.json')
  if (existsSync(file)) throw new Error(`${file} exists; this check is for a fresh CI account`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(
    file,
    JSON.stringify({
      settings: { pluginSystemEnabled: true, experimentalAppRail: true },
      onboarding: { flowVersion: 99, closedAt: 1, outcome: 'completed', lastCompletedStep: 99 }
    })
  )
}

/** `cli(args)` runs `orca` and returns its stdout; `targets()` lists the debugger's targets. */
export async function checkPluginPage({ page, cli, targets, connect, waitFor, must, sample, screenshot }) {
  const count = (selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
  const click = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const shownSize = () =>
    page.evaluate(`(() => { const box = document.querySelector(${JSON.stringify(PAGE)})?.getBoundingClientRect(); return box && box.width > 0 ? Math.round(box.width) + ' × ' + Math.round(box.height) : null })()`)

  await waitFor('the app rail', 60_000, () => count('[data-app-rail-item="workspaces"]'))
  const builtIn = await page.evaluate(`[...document.querySelectorAll('[data-app-rail-item]')].map((item) => item.dataset.appRailItem).join(' ')`)
  // The packaged command line ships only some of the app's modules, so it can miss one it imports.
  must(/orca-plugin\.json: ok/.test(cli(['plugin', 'validate', sample])), 'orca plugin validate reads the sample')
  const fingerprint = JSON.parse(cli(['plugin', 'install', sample, '--json'])).error?.data?.approvalFingerprint
  must(/^ap1-/.test(fingerprint), 'the sample plugin asks for approval')
  must(JSON.parse(cli(['plugin', 'install', sample, '--approve', fingerprint, '--json'])).ok === true, 'the sample plugin installs')

  await waitFor("the page's rail icon", 30_000, () => count(RAIL))
  const items = await page.evaluate(`[...document.querySelectorAll('[data-app-rail-item]')].map((item) => item.dataset.appRailItem).join(' ')`)
  must(items.replace('plugin:local.hello-page/home ', '') === builtIn, `the rail keeps its own items and adds one: ${items}`)

  await click(RAIL)
  const size = await waitFor('the page on screen', 30_000, shownSize)
  const drawn = await waitFor('the page to draw', 30_000, async () => {
    const target = (await targets()).find((item) => item.type === 'webview' && item.url.includes('page.html'))
    if (!target) return null
    const guest = await connect(target.webSocketDebuggerUrl)
    try {
      return await guest.evaluate(`document.getElementById('size')?.textContent`)
    } finally {
      guest.close()
    }
  })
  must(drawn === size, `the plugin's page opens from its rail icon and fills ${size}`)
  if (screenshot) {
    const shot = await page.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(screenshot, Buffer.from(shot.data, 'base64'))
  }
  await click('[data-app-rail-item="workspaces"]')
  must(
    (await shownSize()) === null && (await count('[data-app-rail-item="workspaces"][aria-current="page"]')) === 1,
    'Workspaces leaves the page'
  )
  must(JSON.parse(cli(['plugin', 'open', 'local.hello-page', '--panel', 'home', '--json'])).ok === true, 'orca plugin open answers for the page')
  await waitFor('the page from the command line', 30_000, shownSize)
  must(true, 'orca plugin open shows the page')
}
