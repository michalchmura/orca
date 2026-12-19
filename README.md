# michalchmura/orca — NovaQuantis patch line for Orca

This fork carries a small patch series on top of [stablyai/orca](https://github.com/stablyai/orca).
The series adds the plugin host on headless `orca serve` (orcad), ported from upstream PR
[#54680](https://github.com/stablyai/orca/pull/54680), and a loopback panel gateway that shows a
server plugin's panel in a paired desktop's browser tab (patch 0003, see
[Server plugin panels on the desktop](#server-plugin-panels-on-the-desktop)). Patch 0004 answers a
bot's Needs you ask from its chat row ([#70416](https://github.com/stablyai/orca/issues/70416)); it
needs a desktop app built with these patches. The fork publishes headless
`orca-server` tarballs built from upstream releases plus these patches. The other
patches leave the desktop app as it is.

## Branches

| Branch | What it is |
| --- | --- |
| `nq/automation` (default) | This README, `patches/`, the workflow, and the smoke script. |
| `main` | A clean mirror of upstream `main`. Never commit to it. |
| `nq/main` | Upstream `main` plus `patches/`. Rebuilt hourly. Shows early when the next release will conflict. |
| `nq/release` | The latest released upstream tag plus `patches/`. This is the source of the newest fork release. |

The fork does not run upstream's own workflows. The sync job disables any that a mirrored push
registers, and cancels their runs. It leaves the fork's own workflows alone: those are
`.github/workflows/nq-*.yml` with names starting `nq `.

## PR check

`.github/workflows/nq-pr-check.yml` runs on every PR into `nq/automation` and on every push to it.
Its one job, `pr-check`, takes about a minute and builds nothing. It runs actionlint (with
shellcheck) on the workflows, `node --check` on `scripts/*.mjs`, and `git am --3way patches/*.patch`
on upstream `main` and on the latest upstream release. Branch protection on `nq/automation`
requires `pr-check`.

## How the hourly job works

The workflow is `.github/workflows/nq-sync-release.yml`. It runs at minute 23 of every hour and on
`workflow_dispatch`, which accepts an `upstream_tag` input, a `rebuild` flag and `dry_run` (build and smoke a branch, publish nothing). Its concurrency
group makes runs queue instead of overlapping.

1. **plan**: picks the latest stable upstream release (`gh release view -R stablyai/orca`). It
   hashes `patches/*.patch` to get the series hash and finds the next free `<tag>-nq.<n>`. It
   stops if a release for this tag and series hash already exists.
2. **track-main**: fast-forwards `main` from upstream, then applies `patches/` to upstream `main`
   and pushes `nq/main`.
3. **build** (x64 and arm64, on GitHub-hosted runners): checks out the upstream tag, runs
   `git am --3way patches/*.patch`, then `pnpm tc:node` and the tests the patches touch. It builds
   the orcad template, packs `orca-server-linux-<arch>.tar.gz`, and runs two smokes: upstream's
   start/pair/terminal smoke and `scripts/nq-plugin-smoke.mjs`. The plugin smoke fails on stock
   orcad with "Plugin service is not available on this runtime". It then loads a fixture plugin
   and drives the panel gateway over HTTP: single-use link, same-origin POST, path cookie,
   sandboxed frame, and a bridge call that reaches the plugin's worker.
4. **publish**: creates the GitHub release `<tag>-nq.<n>`. It attaches both tarballs and an
   `orca-server-sha256sums.txt` in upstream's format. The notes record `nq-upstream:` and
   `nq-series:`.
5. **report-failure / close-failure**: any failed job opens one issue labelled `nq-sync-failure`,
   or updates the open one. The issue lists the failing job and step and quotes the last log lines.
   A later green run closes it. A failed run never publishes a release.

**Why release tags, not every main commit.** Upstream cuts a stable release about once a day
(v1.4.305 to v1.4.314 took seven days). Each release has a qualified `package.json` version.
`nq orca install|update` already installs these release tarballs. Upstream `main` gets dozens of
commits an hour and carries the stale `package.json` version 1.4.214. That version would break
plugin `engines.orca` checks and the desktop's version admission. So releases follow tags, and
`nq/main` only tracks whether `main` still applies.

**Version scheme.** The tag is `v1.4.314-nq.1`, then `-nq.2` if the patch series changes on the same
upstream tag. Upstream never uses an `-nq.` suffix, so the tags cannot collide. The build stamps
the app version as `1.4.314+nq.<n>` (semver build metadata) into `package.json` before building.
That string is what `VERSION`, `orca-ide --version`, `orcad/out/package.json` and the server's
status `appVersion` report, so the desktop's Settings → Updates → Servers row shows it.

Build metadata, not a prerelease, because every version comparison ignores it:
`compareAppVersions` (`src/shared/app-lifecycle/identity/app-version.ts`) drops the `+…` part, so
the desktop reads the server as equal to `1.4.314` and shows it as up to date. Plugin
`engines.orca` checks (`satisfiesOrcaEngineRange`) ignore it too. A prerelease such as
`1.4.314-nq.1` would sort *below* `1.4.314`: the desktop would mark the server older than itself
(a manual update, or an offered stock update wherever the server's self-updater runs), and
`engines.orca: ">=1.4.314"` plugins would refuse to load. When the desktop runs the same upstream
version, its row reads `1.4.314+nq.2 → 1.4.314` next to a green "Up to date": the label compares
the strings, while the status uses `compareAppVersions`. That arrow is not an update offer.

Releases cut before this stamp (`v1.4.314-nq.1`) report plain `1.4.314`. The plan step only
counts a release as done for a patch series when its notes carry `nq-app-version:`.

### Secrets

- `NQ_PUSH_TOKEN` (optional, recommended): a fine-grained PAT for this repo only, with Contents
  read/write and Workflows read/write. Without it, the job pushes with `GITHUB_TOKEN`. That works
  until the new upstream commits change `.github/workflows/`: GitHub refuses those pushes from
  `GITHUB_TOKEN`. The job then only warns. The release is still published, with its tag on the
  `nq/automation` commit that built it, and its notes name the exact upstream tag and patch hash,
  so it stays reproducible. `GITHUB_TOKEN` pushes start no workflows. Pushes with the PAT do, so
  the quarantine step disables upstream workflows once a push has registered them.

## Server plugin panels on the desktop

Patch 0003. The desktop app draws panels, custom editors and status items only for plugins
installed on the desktop itself: its frames load from local files over IPC
(`orca-plugin-frame://`), and the web client turns plugins off. Putting a server plugin into the
Mac's sidebar needs a fork of the desktop app. This fork does not build one (see
[What is left](#what-is-left)). It uses what the stock desktop already does instead: it forwards a
paired server's loopback ports over the authenticated runtime connection (`network.portForward.v1`)
and opens a server terminal's `http://127.0.0.1:<port>` links through that forward.

On a fork server, `orca plugin open <plugin-key> [--panel <id>]` prints a link to a loopback panel
gateway instead of failing with "only the Orca desktop app can do this":

```text
$ orca plugin open michalchmura.ensemble
Ensemble (michalchmura.ensemble/dashboard) on nq-spark-2: Cmd/Ctrl-click to open it in your desktop's browser (single use, until 2026-12-19T13:33:24.739Z):
http://127.0.0.1:40915/open?t=…
```

### Open a panel from the Mac

1. Install a fork release on the server (above) that includes patch 0003. The Mac keeps the
   official desktop app; nothing is installed on it.
2. On the Mac, open a terminal on that server in Orca: a workspace that runs on the paired
   server, so the terminal runs there.
3. Run `orca plugin list` to find the plugin key, then `orca plugin open <plugin-key>`. Add
   `--panel <id>` when the plugin has more than one panel.
4. Within 2 minutes, Cmd-click the printed link. Orca forwards the port and opens the link in the
   default browser, or in Orca's own browser when **Open links in Orca** is on.
5. The page names the plugin, its version and the server it comes from. Check them, then press
   **Open panel**. The panel opens in that tab. The bar above it shows the plugin's status items
   (read-only) and **Close session**.

A link works once. Reloading the tab keeps it working for 12 hours, or until **Close session**
or a server restart. For a new tab, run `orca plugin open` again. If Cmd-click does nothing (the
terminal is not on the server), forward the port in the **Ports** panel and open the link with
the forwarded port in its place.

### Safety

Other accounts on a shared box reach 127.0.0.1 too, so the gateway trusts nothing that arrives
there by itself:

- The link token is 256 bits, expires after 2 minutes, and is spent by the first redeem. Only a
  POST from the gateway's own confirm page (same `Origin`) spends it, so link previews and
  prefetchers cannot. The server keeps only its SHA-256. It is printed to the terminal of whoever
  ran `orca plugin open`, never put in argv, logs or the process table.
- Redeeming sets an `HttpOnly; SameSite=Strict` cookie scoped to the tab's random path
  (`/p/<id>/`), so it never rides requests to other localhost pages on the Mac. Every tab request
  needs both the path and its cookie. State-changing calls also need same-origin `Origin`, and
  calls need an `X-Orca-Panel` header.
- Only loopback `Host` names pass (`127.0.0.1`, `localhost`, `[::1]`, any port), which stops DNS
  rebinding. The gateway listens on 127.0.0.1 only, on an ephemeral port
  (`ORCA_PLUGIN_GATEWAY_PORT` pins one).
- The plugin's HTML runs in Orca's existing srcdoc panel shell, in an iframe sandboxed twice: the
  `sandbox="allow-scripts"` attribute, and a `Content-Security-Policy: sandbox allow-scripts`
  header with `connect-src 'none'`. That gives it an opaque origin: no fetch, no cookies, no
  storage of the gateway's origin, no top navigation, no popups. Nothing in the browser can touch
  the Mac's files.
- Its host calls go through the server's panel controller with a server-held session token, the
  same capability checks and budgets as on the desktop, and no desktop origin. User-gesture
  methods (`shell.openExternal`, `files.saveAs`) stay refused. What a panel does, it does on the
  server, with the permissions approved for that plugin there.
- The banner is drawn by the gateway outside the frame. A plugin cannot change it.

### What is left

- **Custom editors**: they open files from the desktop's editor, so they still need the desktop
  app. `orca plugin open --editor` on a fork server refuses with that reason.
- **Sidebar panels and live status items in the Mac's status bar**: they need a fork desktop
  build (Plan B). For macOS arm64 that means an unsigned or ad-hoc signed app, or Developer ID
  signing and notarization with the owner's Apple account. Unsigned builds need
  `xattr -dr com.apple.quarantine` after every download, Squirrel.Mac will not update them, the
  update feed is hard-coded to stablyai (`MAIN_RELEASE_REPO`), and TCC and keychain prompts come
  back on every rebuild. The real fix belongs upstream (#52269, #30852, #37788).
- **Theme and workspace context**: the tab follows the browser's light or dark preference with
  no Orca design tokens, so panels fall back to their own colours. A panel that reads "the current
  workspace" has none in a tab. Panels built as TSX components (`ui: "components"`) need the
  desktop app.
- Checked with headless Chromium on Linux against a throwaway fork server: the fixture panel and
  michalchmura.ensemble 0.5.28 render and talk to their workers. Not yet checked in Safari, and
  the Mac's Cmd-click forward is upstream's existing port-forward routing, not exercised from a
  Mac in this change.

## Updating the patches

When **Apply patches** fails, the issue names the conflicting patch. To rebase the series:

```sh
git clone https://github.com/michalchmura/orca && cd orca
git fetch https://github.com/stablyai/orca.git 'refs/tags/v1.4.315:refs/tags/v1.4.315'
git checkout -b rebase v1.4.315
git am --3way ../path/to/nq/automation/patches/*.patch   # resolve, git am --continue
pnpm install && pnpm tc:node                              # plus the patch tests
git format-patch -o /tmp/p v1.4.315..HEAD
# replace patches/ on nq/automation with /tmp/p/*.patch, commit, push; then run the workflow
```

Keep the series rebaseable: one commit per concern, as few desktop files as possible. Upstream
authorship stays on the ported commit.

## Pick up a release

### Spark hosts set up by `nq orca` (paired headless server)

The Spark boxes do **not** run the SSH-managed orcad that the Mac installs. `nq orca install` sets
up the headless `orca-server` tarball from `github.com/stablyai/orca` as a systemd user unit:
`~/.local/share/orca-server/releases/<v>`, a `current` symlink, `orca-server.service`, and
`orca-update.timer` running `nq orca update` hourly. The Mac pairs with it. `orca status` reports
`installMode: unsupported-headless-serve`, so neither orcad nor the desktop updates it. Only
`nq orca update` does. Installing a fork release means swapping that tarball:

```sh
V=v1.4.314-nq.2; ARCH=arm64            # x64 on Intel hosts
DIR=~/.local/share/orca-server/releases/${V#v}
TMP=$(mktemp -d)
gh release download "$V" -R michalchmura/orca -p "orca-server-linux-$ARCH.tar.gz" -p orca-server-sha256sums.txt -D "$TMP"
(cd "$TMP" && sha256sum -c --ignore-missing orca-server-sha256sums.txt)
mkdir -p "$DIR" && tar -xzf "$TMP/orca-server-linux-$ARCH.tar.gz" -C "$DIR" --strip-components=1
# Otherwise the hourly nq update moves this account back to stock when upstream releases:
systemctl --user disable --now orca-update.timer
ln -sfn "releases/${V#v}" ~/.local/share/orca-server/current
systemctl --user restart orca-server.service    # terminals survive: the daemon outlives the server
orca plugin list                                 # answers instead of "Plugin service is not available"
```

Roll back with `ln -sfn releases/1.4.314 ~/.local/share/orca-server/current`, restart the service,
then `systemctl --user enable --now orca-update.timer`.

**Can the desktop overwrite this server?** Not on these hosts today:

- The desktop never auto-updates a paired server. Its **Update behavior** setting covers the app
  itself; server rows update only from **Update** / **Update all**, and only rows in phase
  `available` or `failed` (`startRemoteServerUpdates`).
- A row becomes `available` only when the server advertises a working self-updater
  (`remoteUpdateSupport.automatic`). orcad enables it only on **linux-x64** node tarballs run with
  `serve --supervise` (`orcadRemoteUpdaterLaunchArch`: "arm64 stays gated off"). The Spark boxes
  are arm64, so `orca-ide status --json` reports `automatic: false, manualOnly: true` and the row
  can only say up to date or "update manually".
- `nq orca update` (the `orca-update.timer`) is the one thing here that installs stock builds.
  The switch above disables it; keep it disabled while a fork release is live.

On an **x64** host the self-updater is on, and **Update all** would replace the fork with the
stock release the desktop pins, once the desktop is newer than the server. Do not press it for
that row, or run the unit without `serve --supervise` (the updater needs a supervisor-owned launch);
systemd's `Restart=on-failure` still restarts it. Each new upstream tag can lift the arm64 gate, so
check `remoteUpdateSupport` in `orca-ide status --json` after switching to a new release.

The desktop app on the Mac can stay the official build. Plugin RPC, hooks, events and MCP sync run
on the server. Manage the server's plugins from the Mac with `orca plugin … --environment <server>`,
or on the box with `orca-ide plugin …`. A server plugin's panel opens in a browser tab on the Mac
through the panel gateway (below); it does not join the Mac's sidebar (upstream #52269).

A cleaner long-term setup: give `nq orca install|update` a release-repo option, such as
`--repo michalchmura/orca`. The fork's asset names and checksum file already match upstream's.
Its `--version` hold would then also cover fork tags.

### Hosts the Mac manages over SSH (Settings → SSH Hosts)

Here the desktop app owns orcad, and no setting or environment variable points it at this fork:

- The Mac installs its orcad under the SSH login's `~/.orca-remote` with data in `~/.orca`, never
  in `~/.local/share/orca-server`, so this path cannot overwrite a paired fork server. On every
  connect it activates its own bundled build when that differs from the active one
  (`planManagedOrcadAutoUpdate`), whatever the Update behavior setting says.
- On connect, the Mac uploads the orcad bundled inside its own app. The readiness probe accepts
  only a server whose launcher build hash matches the bundle that client holds
  (`probeManagedOrcadReadiness`). If you replace files on the host by hand, the Mac rejects the
  server and redeploys its own.
- **Update** in Settings downloads from `https://github.com/stablyai/orca/releases`. The repo is
  hard-coded (`MAIN_RELEASE_REPO`), and the asset must be on a GitHub release host. The only
  override (`ORCA_TEST_ORCAD_UPDATE_RELEASE_BASE_URL`) works only in an isolated E2E profile
  (`ORCA_E2E_USER_DATA_DIR`) and only against a loopback URL.

So an SSH-managed host gets the plugin host only from a **fork build of the desktop app**, which
bundles the patched orcad. This fork does not build one yet. If it ever must:

- Build on a `macos-15` GitHub runner (free for public repos), using upstream's mac release
  workflow.
- Without an Apple Developer ID certificate and notarization credentials (an Apple Developer
  Program membership), the app is unsigned or ad-hoc signed. Gatekeeper blocks a downloaded copy
  until you run `xattr -dr com.apple.quarantine`. Squirrel.Mac auto-update refuses unsigned
  builds, and the built-in updater feed is stablyai's anyway. macOS ties privacy permissions
  (Accessibility, Screen Recording) and the Safe Storage keychain entry to the code signature, so
  every rebuild prompts again. With the official bundle id, the build would also fight the
  official app over its keychain items.
- Signing needs the `.p12`, its password, an App Store Connect API key, and electron-builder's
  `CSC_*` / `APPLE_*` environment variables as secrets.

Prefer a paired headless server (the `nq orca` setup above) for hosts that need plugins. That
needs no desktop fork.
