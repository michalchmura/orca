# michalchmura/orca — NovaQuantis patch line for Orca

This fork carries a small patch series on top of [stablyai/orca](https://github.com/stablyai/orca).
It publishes headless `orca-server` tarballs and a [Mac app](#mac-app), built from upstream releases
plus the patches below.

## Changes on top of upstream

One row per patch file. "Server" includes the server that the fork's Mac app installs on SSH hosts.
Upstream states are as of 2026-12-20.

| What changes for you | Applies to | Code | Added in | Upstream |
| --- | --- | --- | --- | --- |
| Plugins run on a headless `orca serve`: their workers, hooks, events and the `orca plugin` commands work there without the desktop app. | Server | [0001](patches/0001-feat-orcad-host-plugins-on-headless-orca-serve.patch) | [`05aa634`](https://github.com/michalchmura/orca/commit/05aa634536fc40a5b16551e63793e359e301a8e3) | PR [#54680](https://github.com/stablyai/orca/pull/54680), open (this is a port of it) |
| When a plugin hook set to deny on error fails, the refusal you see is one short line instead of a stack trace with the host's file paths. | Both | [0002](patches/0002-fix-plugins-keep-a-fail-closed-hook-s-reason-short-a.patch) | [`05aa634`](https://github.com/michalchmura/orca/commit/05aa634536fc40a5b16551e63793e359e301a8e3) | None |
| `orca plugin open` on a server prints a single-use link that opens the plugin's panel in a browser tab on your paired desktop ([details](#server-plugin-panels-on-the-desktop)). | Server | [0003](patches/0003-feat-orcad-open-a-server-plugin-s-panel-in-a-paired-.patch) | [#8](https://github.com/michalchmura/orca/pull/8) | Issues [#52269](https://github.com/stablyai/orca/issues/52269) and [#30852](https://github.com/stablyai/orca/issues/30852), both open |
| You can answer a bot's Needs you ask with buttons in its chat row, when it has one decision and a single pick. | Mac app | [0004](patches/0004-feat-bots-answer-a-Needs-you-ask-from-its-chat-row.patch) | [#10](https://github.com/michalchmura/orca/pull/10) | Issues [#70416](https://github.com/stablyai/orca/issues/70416) and [#82756](https://github.com/stablyai/orca/issues/82756), open; PR [#74338](https://github.com/stablyai/orca/pull/74338), open |
| `orca bot avatar --bot <id> --environment <server> --json` prints a bot's avatar: its kind, reference, revision and uploaded image. It only reads, and works with paired servers that run official Orca. It checks the image against its reference, and fails with `bot_avatar_unavailable` when the server cannot read an uploaded picture. | Both | [0005](patches/0005-feat-cli-read-a-bot-s-avatar-with-orca-bot-avatar.patch) | [#20](https://github.com/michalchmura/orca/pull/20) | Issue [#53278](https://github.com/stablyai/orca/issues/53278), open; PR [#75000](https://github.com/stablyai/orca/pull/75000), open |
| While a workspace or bot of a paired server has the focus, a plugin's sidebar panel shows that server's own copy of the plugin, in Orca's window. Its file editors open in the main area. Plugins opt in; `michalchmura.ensemble` does ([details](#server-plugin-panels-in-the-window)). | Both | [0006](patches/0006-feat-plugins-show-a-paired-server-s-plugin-panel-in-.patch) | [#23](https://github.com/michalchmura/orca/pull/23) | Issue [#52269](https://github.com/stablyai/orca/issues/52269), open |
| The Needs you row takes your own answer next to the options: typed text, plus images by paste, drop or the file picker. They go to the bot's server as files it can open. Questions without options get the same field. The draft stays with its question, also after a failed send or a restart. | Mac app | [0007](patches/0007-feat-bots-take-typed-text-and-images-as-a-Needs-you-.patch) | [#25](https://github.com/michalchmura/orca/pull/25) | Issue [#70416](https://github.com/stablyai/orca/issues/70416), open |
| A plugin can declare full pages in `orca-pages.json`, so that one release works in every Orca: up to eight pages, each over the whole main area or beside the workspace list, and kept loaded while you work elsewhere if it asks for that. The page itself, its icon, its menus and its place in Back and Forward are official Orca's own since v1.4.330. An older official Orca loads the same plugin without the pages ([details](#plugin-pages)). | Both | [0008](patches/0008-feat-plugins-let-a-plugin-add-a-full-page-to-the-app.patch) | [#26](https://github.com/michalchmura/orca/pull/26) | Issues [#66337](https://github.com/stablyai/orca/issues/66337), [#42080](https://github.com/stablyai/orca/issues/42080) and [#12531](https://github.com/stablyai/orca/issues/12531), open; PR [#75151](https://github.com/stablyai/orca/pull/75151), open; PR [#102224](https://github.com/stablyai/orca/pull/102224), merged, has full pages of its own since v1.4.330; PRs [#36360](https://github.com/stablyai/orca/pull/36360) and [#42085](https://github.com/stablyai/orca/pull/42085) by others, open |
| `orca agent read --json` gives every entry an id, a time and who wrote it: a human, the bot, another agent, or Orca itself ([details](#reading-and-opening-messages)). | Both | [0009](patches/0009-feat-cli-expose-per-message-id-timestamp-and-authorT.patch) | [#30](https://github.com/michalchmura/orca/pull/30) | PR [#70590](https://github.com/stablyai/orca/pull/70590), open (this is a port of it) |
| The plugin call `workspace.open` can open one chat at one message, also a closed chat and a chat on a paired server. It says when the message is gone ([details](#reading-and-opening-messages)). | Mac app | [0010](patches/0010-feat-plugins-open-a-chat-at-a-message-with-workspace.patch) | [#28](https://github.com/michalchmura/orca/pull/28) | Issue [#72818](https://github.com/stablyai/orca/issues/72818), open; PR [#75139](https://github.com/stablyai/orca/pull/75139), open |
| `orca agent read --messages` leaves out tool calls, and `--before` reads older pages, back to the chat's latest `/clear`. `typedInOrca` marks the messages Orca recorded its user typing. A server without this patch refuses both flags ([details](#reading-and-opening-messages)). | Both | [0011](patches/0011-feat-agent-page-agent-read-back-leave-out-tool-calls.patch) | [#30](https://github.com/michalchmura/orca/pull/30) | Issue [#58577](https://github.com/stablyai/orca/issues/58577), open; PR [#47953](https://github.com/stablyai/orca/pull/47953), open, pages with `--cursor` |
| `orca orchestration send --file` also works with `--chat new`, so a new chat with a bot starts with your images. `--no-reply` lets a plugin or script mail a bot on a paired server with `--on`, with files. A server without this patch refuses the whole message ([details](#sending-files-to-a-bot)). | Both | [0012](patches/0012-feat-orchestration-send-files-with-a-new-chat-and-to.patch) | [#32](https://github.com/michalchmura/orca/pull/32) | Issues [#60436](https://github.com/stablyai/orca/issues/60436) and [#57079](https://github.com/stablyai/orca/issues/57079), open; PRs [#60557](https://github.com/stablyai/orca/pull/60557) and [#51348](https://github.com/stablyai/orca/pull/51348) by others, open, refuse `--chat new` |
| `orca bot set --bot <name> --claude-account <account>` runs one bot and all its workers on one saved Claude account, whatever the server selects. At its limit, or once it is signed out or removed, they go on with the next saved Claude account that has room and return when it has room again; nobody else's account changes ([details](#a-claude-account-for-one-bot)). | Server; on a Mac for bots that run there | [0013](patches/0013-feat-bots-run-a-bot-and-its-workers-on-a-Claude-acco.patch), [0031](patches/0031-feat-bots-prepare-a-chat-s-launch-on-its-bot-s-own-C.patch), [0032](patches/0032-fix-bots-keep-a-bot-s-own-account-when-a-manual-swit.patch) (a manual switch of the host's account leaves its chats alone), [0033](patches/0033-feat-bots-let-the-next-saved-Claude-account-stand-in.patch) (the next account stands in) | [#33](https://github.com/michalchmura/orca/pull/33) | PR [#59811](https://github.com/stablyai/orca/pull/59811) by arkadiyg, open (same command and stored field, without workers); issues [#47020](https://github.com/stablyai/orca/issues/47020) and [#72196](https://github.com/stablyai/orca/issues/72196), open |
| `orca bot set --bot <name> --fallback codex` lets a bot, its automation runs and its workers go on with Codex once no saved Claude account has room, in the same chat with its history, and return to Claude when it has room again. The list can name more agents, in order ([details](#codex-after-claude)). | Both | [0034](patches/0034-feat-bots-ordered-fallback-agents-that-take-over-a-c.patch) (bots) and [0035](patches/0035-feat-orchestration-ordered-fallback-agents-for-unatt.patch) (workers), ports by rimusz; [0036](patches/0036-feat-bots-use-every-Claude-account-before-the-next-a.patch) (every Claude account first, the way back, and the notices) | [#111](https://github.com/michalchmura/orca/pull/111) | PRs [#75866](https://github.com/stablyai/orca/pull/75866) and [#75867](https://github.com/stablyai/orca/pull/75867) by rimusz, open; 0036 is fork only, issue [#67390](https://github.com/stablyai/orca/issues/67390) asks for the way back |
| Cmd+\` shows or hides Orca from any app. Cmd+[ and Cmd+] step back and forward through the screens you viewed, each with its tab, splits, sidebars and open bot item, also on paired servers and after a restart. All three can be changed or turned off in **Settings > Shortcuts** ([details](#shortcuts-to-get-back-to-a-screen)). | Mac app | [0014](patches/0014-feat-navigation-show-or-hide-Orca-from-any-app-and-s.patch) | [#35](https://github.com/michalchmura/orca/pull/35) | Issue [#58595](https://github.com/stablyai/orca/issues/58595), open; PRs [#7203](https://github.com/stablyai/orca/pull/7203), [#58599](https://github.com/stablyai/orca/pull/58599) and [#10002](https://github.com/stablyai/orca/pull/10002) by others, open |
| `orca repo list --icons --json` adds each project's icon, ready for a web page: a picture, an emoji, one of Orca's drawings as SVG with its color, or letters. It also works for paired servers that run official Orca ([details](#project-icons-for-pages)). | Both | [0015](patches/0015-feat-cli-list-each-project-s-icon-ready-to-draw-with.patch) | [#36](https://github.com/michalchmura/orca/pull/36) | None; issue [#49255](https://github.com/stablyai/orca/issues/49255), open, asks to set icons |
| A plugin can show a number on its own icon in the left app rail, and on the Dock icon, where it is added to Orca's own unread count. It goes away at zero and when the plugin stops ([details](#plugin-badges)). | Mac app; the rail also on Linux and Windows | [0016](patches/0016-feat-plugins-let-a-plugin-show-a-count-on-its-rail-i.patch) | [#37](https://github.com/michalchmura/orca/pull/37) | Issues [#45812](https://github.com/stablyai/orca/issues/45812) (the same call), [#49269](https://github.com/stablyai/orca/issues/49269), [#47354](https://github.com/stablyai/orca/issues/47354) and [#72211](https://github.com/stablyai/orca/issues/72211), open |
| Cmd+[ and Cmd+] also step through what you opened inside a view: a bot's items, panel tabs and settings, Settings sections, and the tabs of Tasks, Skills and Plugins. A plugin page or panel can add its own steps ([details](#steps-inside-a-plugin-page)). | Mac app | [0017](patches/0017-feat-navigation-Back-and-Forward-step-through-what-w.patch) | [#38](https://github.com/michalchmura/orca/pull/38) | Issue [#58595](https://github.com/stablyai/orca/issues/58595), open; PR [#58599](https://github.com/stablyai/orca/pull/58599) by others, open, covers Settings sections |
| Links in a chat, in item text and comments to GitHub and GitLab issues, pull and merge requests, and to Orca agents, bots, items and workspaces show as one-line pills with their state in GitHub's and GitLab's own icons and colors, kept fresh while in view. Hover or focus shows more, a click opens the same thing as before ([details](#links-in-a-chat)). | Mac app; a paired server adds the pipeline of merge requests and the review state of pull requests, and GitLab links in its chats stay plain without it | [0018](patches/0018-feat-native-chat-show-chat-links-to-issues-agents-bo.patch) | [#39](https://github.com/michalchmura/orca/pull/39) | Issues [#47036](https://github.com/stablyai/orca/issues/47036) and [#41211](https://github.com/stablyai/orca/issues/41211), open; PR [#75344](https://github.com/stablyai/orca/pull/75344), open, without links to comments and messages; PRs by others, open: [#41212](https://github.com/stablyai/orca/pull/41212) covers GitHub and GitLab, [#72557](https://github.com/stablyai/orca/pull/72557) chat links |
| `orca agent read --json` shows what an open prompt in a chat asks: its message, the command or plan, the questions and the choices ([details](#what-an-open-prompt-asks)). It cannot answer. | Both | [0020](patches/0020-feat-agent-show-an-open-prompt-s-text-and-choices-in.patch) | [#42](https://github.com/michalchmura/orca/pull/42) | None |
| `orca plugin open <key> --panel <id> --focus` gives the panel or page the keyboard, so a plugin's shortcut can open it ready to type. The window stays where it is ([details](#a-plugins-own-keys)). | Mac app | [0022](patches/0022-feat-plugins-open-a-plugin-panel-with-the-keyboard-i.patch) | [#45](https://github.com/michalchmura/orca/pull/45) | PR [#75422](https://github.com/stablyai/orca/pull/75422), open |
| When a plugin updates, its new version starts at once and takes everything new, while the old worker finishes in the background the requests, hooks and events it already took, for at most five minutes. Before, an update cut them off. A plugin that is turned off, removed or loses its approval stops at once, old and new worker alike. | Both | [0023](patches/0023-fix-plugins-let-a-replaced-worker-finish-its-accepte.patch) | [#46](https://github.com/michalchmura/orca/pull/46) | Issue [#75403](https://github.com/stablyai/orca/issues/75403); PR [#75404](https://github.com/stablyai/orca/pull/75404), open |
| Only a person's window gives agents more access: a chat's permission mode, a new chat's mode, the new-chat and terminal defaults, terminal arguments, command and environment, and a bot's mode. Programs, plugins and the CLI can still lower it. An agent or automation that a program starts, saves or edits gets at most what a person set. With **Let coordinators approve worker permissions** on, an agent's approval counts only from that worker's coordinator, proven by its own launch secret ([details](#who-gives-agents-more-access)). | Both | [0024](patches/0024-feat-permissions-only-a-person-widens-agent-permissi.patch), [0029](patches/0029-feat-permissions-let-programs-lower-a-chat-s-permiss.patch) (a running chat's mode) | [#50](https://github.com/michalchmura/orca/pull/50), [#130](https://github.com/michalchmura/orca/pull/130), [#131](https://github.com/michalchmura/orca/pull/131) | In part: PR [#76673](https://github.com/stablyai/orca/pull/76673) refuses every change of a running chat's mode from a program, also a lower one |
| A plugin's panel or page can open a file an agent attached in a chat, also one on a paired server, in the computer's default app: pictures, PDF, HTML, Markdown, text, CSV and office documents of up to 50 MB, from the chat attachment store only. Orca asks you before a plugin's first file, naming the file and its computer, and can remember your yes for that plugin. Bot Fleet opens a file named in an item this way ([details](#opening-a-chats-files-from-a-plugin)). | Mac app | [0025](patches/0025-feat-plugins-open-a-chat-attachment-from-a-panel-wit.patch) | [#58](https://github.com/michalchmura/orca/pull/58) | Issue [#75519](https://github.com/stablyai/orca/issues/75519), open; PR [#75520](https://github.com/stablyai/orca/pull/75520), open |
| In a chat that runs in a folder, such as a bot's, `owner/repo#123` (and `group/project!12`) becomes a pill when it names a project your `gh` or `glab` account owns, collaborates on or reaches through an organization or group: on github.com or gitlab.com, whichever has it. Any other reference, and a bare `#123`, stays text, since its host or project would be a guess ([details](#links-in-a-chat)). | Mac app | [0026](patches/0026-feat-native-chat-link-owner-repo-n-in-folder-chats-s.patch) | [#67](https://github.com/michalchmura/orca/pull/67), [#76](https://github.com/michalchmura/orca/pull/76) | Issue [#76096](https://github.com/stablyai/orca/issues/76096), open; PR [#76106](https://github.com/stablyai/orca/pull/76106), closed: it linked every `owner/repo#123` to github.com; the account list was offered there |
| A file an agent names in its chat reply as `@<path>` of the chat's attachment store, such as one it attached to an item with `orca bot item comment --file`, shows as a file card under the reply instead of the path. Pictures and PDFs show on the card (a PDF's first page), also for a chat on a paired server; a click opens the file as other chat files open ([details](#files-in-an-agents-reply)). | Mac app | [0027](patches/0027-feat-native-chat-show-files-an-agent-reply-names-as-.patch) | [#70](https://github.com/michalchmura/orca/pull/70) | Issue [#76122](https://github.com/stablyai/orca/issues/76122), open; PR [#76126](https://github.com/stablyai/orca/pull/76126), open; part of issue [#74868](https://github.com/stablyai/orca/issues/74868), open |
| In a bot's chat, a bare `!72` becomes a merge request pill when every live workspace the bot made is a checkout of one gitlab.com project that your `glab` account can reach. A bare `#12` there still stays text, since it names the bot's own items, and a bot that works on several projects links none ([details](#links-in-a-chat)). | Mac app | [0028](patches/0028-feat-native-chat-link-n-in-a-bot-s-chat-to-the-GitLa.patch) | [#82](https://github.com/michalchmura/orca/pull/82) | Not offered: it builds on 0026's account list, which upstream did not take ([#76106](https://github.com/stablyai/orca/pull/76106)) |
| Settings → Updates orders servers by their fork build too: one on `1.4.316+nq.21` reads "Older than this app" next to an app on `1.4.316+nq.24`, not "Up to date". An SSH host the app manages is offered the app's newer build, and one on a newer build keeps it instead of being replaced on connect ([details](#hosts-the-mac-manages-over-ssh-settings--ssh-hosts)). A server on a fork build refuses the official self-update, so **Update** cannot replace it ([details](#servers-follow-new-releases-by-themselves)). | Both | [0030](patches/0030-fix-updates-order-servers-by-their-nq-build-in-the-v.patch) | [#87](https://github.com/michalchmura/orca/pull/87), [#92](https://github.com/michalchmura/orca/pull/92), [#130](https://github.com/michalchmura/orca/pull/130) | None, fork only |
| The official updater is off, so it cannot replace the fork's app; **Check for Updates** shows the fork's update command instead ([details](#updates)). | Mac app | [mac/0001](patches/mac/0001-nq-keep-upstream-s-updater-off-in-fork-builds-of-the.patch) | [#9](https://github.com/michalchmura/orca/pull/9) | None, fork only |
| Nothing visible: it keeps the server's plugin code (0001 and 0003) out of the app's startup files, which upstream's build check requires. | Mac app | [mac/0002](patches/mac/0002-nq-keep-the-orcad-plugin-host-out-of-the-desktop-s-s.patch) | [#9](https://github.com/michalchmura/orca/pull/9) | None, fork only |
| When the [updater](#install-update-go-back) has downloaded a new version, Orca offers to restart for it: **Restart when safe** (chosen by itself after a 10-second countdown), **Restart now** or **Dismiss**. It also asks about plugin updates that want more access ([details](#updates-reach-every-computer)). | Mac app | [mac/0003](patches/mac/0003-nq-offer-to-restart-for-a-downloaded-nq-build-and-as.patch) | [#46](https://github.com/michalchmura/orca/pull/46) | None, fork only |
| macOS asks once, not after every update, whether Orca may use "orca Safe Storage" ([details](#the-keychain-prompt)). | Mac app | [mac/0004](patches/mac/0004-nq-read-the-Safe-Storage-key-through-the-key-helper.patch), [key-helper](key-helper/DESIGN.md) | PR pending | None, fork only |
| Beside a running command, the chat offers **Stop command**: its processes end and the agent carries on, told that you stopped it. While the agent works, **Interrupt & send** beside Send, and on a waiting card, ends the turn and makes that message the agent's next input. Claude and Codex; for other agents, and on a server without this patch, the button reads **Stop turn** ([details](#stop-a-command-or-force-a-message-through)). | Both | [0037](patches/0037-feat-native-chat-stop-one-running-command-and-send-a.patch) | [#145](https://github.com/michalchmura/orca/pull/145) | PRs [#102386](https://github.com/stablyai/orca/pull/102386) (Stop command) and [#102387](https://github.com/stablyai/orca/pull/102387) (Interrupt & send), open; issues [#102384](https://github.com/stablyai/orca/issues/102384) and [#102385](https://github.com/stablyai/orca/issues/102385) |

The fork also adds these, which are not patches:

- **Hourly sync and release**: [`nq-sync-release.yml`](.github/workflows/nq-sync-release.yml) follows
  upstream, applies the patches and publishes the server tarballs
  ([details](#how-the-hourly-job-works)).
- **Hourly trigger**: [`nq-tick.yml`](.github/workflows/nq-tick.yml) starts that sync every hour,
  because GitHub's cron skips runs ([details](#the-hourly-trigger)).
- **Version stamp**: the **Stamp the fork version** step in
  [`nq-sync-release.yml`](.github/workflows/nq-sync-release.yml) makes builds report
  `<upstream version>+nq.<n>`, so you can tell them from official ones.
- **Mac app build**: [`nq-mac-app.yml`](.github/workflows/nq-mac-app.yml) builds the patched desktop
  app and attaches it to each release ([details](#how-it-is-built)).
- **Mac updater script**: [`orca-nq.sh`](scripts/orca-nq.sh) installs the Mac app, keeps it up to date
  and can go back to the official one ([details](#install-update-go-back)).
- **Server updater script**: [`orca-nq-server.sh`](scripts/orca-nq-server.sh) keeps a headless Linux
  server on the newest fork release by itself
  ([details](#servers-follow-new-releases-by-themselves)).

## Branches

| Branch | What it is |
| --- | --- |
| `nq/automation` (default) | This README, `patches/`, the workflows, and `scripts/`. `patches/mac/` goes into the Mac app only. |
| `main` | A clean mirror of upstream `main`. Never commit to it. |
| `nq/main` | Upstream `main` plus `patches/`. Rebuilt hourly while all of them fit. For information only. |
| `nq/release` | The latest released upstream tag plus `patches/`. This is the source of the newest fork release. |

The fork does not run upstream's own workflows. The sync job disables any that a mirrored push
registers, and cancels their runs. It leaves the fork's own workflows alone: those are
`.github/workflows/nq-*.yml` with names starting `nq `.

## PR check

`.github/workflows/nq-pr-check.yml` runs on every PR into `nq/automation` and on every push to it.
Its one job, `pr-check`, takes about two minutes and builds nothing. It runs actionlint (with
shellcheck) on the workflows, `node --check` on `scripts/*.mjs`, shellcheck on `scripts/*.sh`, the
tests in `scripts/*.test.mjs` (the server updater, against a fake GitHub and a stubbed systemd), and
`git am --3way` of `patches/*.patch`, then `patches/mac/*.patch`, on the latest upstream release. A
patch that does not apply there fails the check, which names every one of them. It tries upstream
`main` too, but that only gives a warning with the names, because we [refit when upstream
releases](#updating-the-patches). To make it fail the check again, set `MAIN_MUST_FIT` to `'true'` in
that file. The check also refuses
[short blob hashes](#updating-the-patches). Branch protection on `nq/automation` requires a PR and a passing `pr-check`.

Last, it runs upstream's `teammate-rules.test.ts` on the patched release. That test fails when a patch
adds an RPC method without saying whether teammates of a shared bot may call it. Classify the method
in `src/main/runtime/rpc/callers/teammate-method-classes.json`, in the same patch. An unlisted method
is refused at run time.

## How the hourly job works

The workflow is `.github/workflows/nq-sync-release.yml`. [`nq-tick`](#the-hourly-trigger) starts it
every hour, with cron as the fallback. It also runs on `workflow_dispatch`, which accepts an `upstream_tag` input, a `rebuild` flag and `dry_run` (build and smoke a branch, publish nothing). Its concurrency
group makes runs queue instead of overlapping.

1. **plan**: picks the latest stable upstream release (`gh release view -R stablyai/orca`). It
   hashes `patches/*.patch` and `patches/mac/*.patch` to get the series hash (blob hashes count with 11
   digits, so writing them in full makes no release) and finds the next free
   `<tag>-nq.<n>`. It stops if a release for this tag and series hash already exists.
2. **track-main**: fast-forwards `main` from upstream, then applies `patches/` to upstream `main`
   and pushes `nq/main`. Patches that fail here do not fail the run, because releases follow tags.
   `nq/main` then stays as it was, and **main-issue** opens or updates one issue labelled
   `nq-main-conflict` that names every one of them. That issue is for information: nothing needs doing
   before upstream releases. It closes once all of them apply.
3. **build** (x64 and arm64, on GitHub-hosted runners): checks out the upstream tag, runs
   `git am --3way` on each of `patches/*.patch` (one that fails turns the run red, and the rest are
   still tried so that the issue names them all; a new tag that only the
   [set for upstream main](#updating-the-patches) fits gets that set), then `pnpm tc:node` and the tests the patches touch. It builds
   the orcad template, packs `orca-server-linux-<arch>.tar.gz`, and runs three smokes: upstream's
   start/pair/terminal smoke, `scripts/nq-plugin-smoke.mjs` and `scripts/nq-claude-account-smoke.mjs`.
   The last gives one bot an account and checks which account every launched Claude gets, also at
   simulated limits, with a stub Claude and made-up accounts. A second run of it (`--part codex`) checks
   the order across agents with a real Codex CLI that talks to a made-up model
   (`scripts/nq-codex-model-stub.mjs`). The plugin smoke fails on stock
   orcad with "Plugin service is not available on this runtime". It then loads a fixture plugin
   and drives the panel gateway over HTTP: single-use link, same-origin POST, path cookie,
   sandboxed frame, and a bridge call that reaches the plugin's worker.
4. **publish**: creates the GitHub release `<tag>-nq.<n>`, only when the run is on `nq/automation`,
   because Macs install the newest release by themselves. On other branches the run is a dry run. It attaches both tarballs and an
   `orca-server-sha256sums.txt` in upstream's format. The notes record `nq-upstream:` and
   `nq-series:`.
5. **start-mac-app**: starts `nq-mac-app.yml` for the new release. See [Mac app](#mac-app).
6. **report-failure / close-failure**: any failed job opens one issue labelled `nq-sync-failure`,
   or updates the open one. The issue lists the failing job and step, every patch that does not apply on
   the release tag, and the last log lines. A later green run closes it. A failed build never publishes
   a release.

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

Build metadata, not a prerelease, because Orca's version comparison ignores it:
`compareAppVersions` (`src/shared/app-lifecycle/identity/app-version.ts`) drops the `+…` part, so
official updates and plugin `engines.orca` checks (`satisfiesOrcaEngineRange`) treat
`1.4.314+nq.2` as `1.4.314`. A prerelease such as `1.4.314-nq.1` would sort *below* `1.4.314`: the
desktop would mark the server older than itself (a manual update, or an offered stock update
wherever the server's self-updater runs), and `engines.orca: ">=1.4.314"` plugins would refuse to
load.

Only the checks that compare a server with the app count the build, from patch 0030 on:
`1.4.316 < 1.4.316+nq.1 < 1.4.316+nq.10 < 1.4.317` (`remote-server-version-skew.ts`). A server
behind only by its build reads "Older than this app" and gets no **Update** button, because its own
updater can fetch official releases only; [its fork updater](#servers-follow-new-releases-by-themselves)
brings it forward. An SSH host the Mac app manages does get **Update**, which installs the app's own
build, and never replaces a newer build there without Force
([details](#hosts-the-mac-manages-over-ssh-settings--ssh-hosts)). An official desktop app still
shows both as up to date.

Releases cut before this stamp (`v1.4.314-nq.1`) report plain `1.4.314`. The plan step only
counts a release as done for a patch series when its notes carry `nq-app-version:`.

### The hourly trigger

GitHub may delay cron runs and drop them under load ("some queued jobs may be dropped", in
[its docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)).
On 2026-12-19, from 10:23 to 20:23 UTC, cron started 2 of 11 hourly runs, at 15:32 and 19:54. GitHub
shows no reason: the missing runs do not exist, they did not fail.

So `.github/workflows/nq-tick.yml` is a chain. Each run waits in the `nq-tick` environment, whose
60-minute wait timer needs no runner, then starts the sync, the Mac app retry and its own successor.
Cron on `nq-tick` and on the sync only restarts a broken chain. To restart it by hand, run
`gh workflow run nq-tick.yml -R michalchmura/orca`. To stop it, disable the `nq tick` workflow.

### Secrets

- `NQ_PUSH_TOKEN` (optional, recommended): a fine-grained PAT for this repo only, with Contents
  read/write and Workflows read/write. Without it, the job pushes with `GITHUB_TOKEN`. That works
  until the new upstream commits change `.github/workflows/`: GitHub refuses those pushes from
  `GITHUB_TOKEN`. The job then only warns. The release is still published. Its tag, with or
  without the PAT, marks a parentless commit that holds only the release record (`NQ-RELEASE`). The
  record names the upstream tag, the patch hash and the `nq/automation` commit that built it, so the
  release stays reproducible. `GITHUB_TOKEN` pushes start no workflows. Pushes with the PAT do, so
  the quarantine step disables upstream workflows once a push has registered them.

## Mac app

Each fork release gets `orca-nq-macos-arm64.zip` about 40 minutes after its server files. It is
upstream's desktop app with the same patches, plus `patches/mac/`. It is for Apple silicon only:
Intel Macs get no new builds, and the script below says so on one. To build for them again, add
`"x64"` to `MAC_ARCHES` in `nq-mac-app.yml`.

### Install, update, go back

Run these in Terminal.app, not in a terminal inside Orca.

```sh
# Install. Downloads first, then waits for you to quit Orca, replaces it and opens the new one.
curl -fsSL https://raw.githubusercontent.com/michalchmura/orca/nq/automation/scripts/orca-nq.sh | bash -s install

~/.orca-nq/orca-nq status         # installed and newest version
~/.orca-nq/orca-nq update         # update now instead of waiting for the background updater
~/.orca-nq/orca-nq auto off       # stop background updates (auto on starts them again)
~/.orca-nq/orca-nq install v1.4.315-nq.2   # one chosen release; turns background updates off
~/.orca-nq/orca-nq official       # go back to the newest official Orca and stop nq updates
```

After `install`, a LaunchAgent checks every 5 minutes. It downloads a new release, shows a
notification, and replaces the app the next time Orca is closed. While it waits for that, it keeps
checking, and a newer release replaces the download. You get one notification per release. The script
never quits Orca itself: Orca offers to restart ([details](#updates-reach-every-computer)). If the app
in `/Applications` is the official one, it does nothing.

The same run updates the plugins of this Mac and of every paired server while Orca is open
([details](#updates-reach-every-computer)). It does so beside the app's update: an Orca or a server that
does not answer, for example while macOS shows a keychain prompt, holds up only the plugins.

Only one run works at a time. `install`, `update` and `official` stop a background run that is still
waiting and do the work themselves. If another of these commands is already running, they stop with a
message. Neither a background run nor `update` replaces an app that is newer than its download. Only
a tag you choose, `official`, or `install` over the official app can install an older version.

Do not download the zip in a browser: macOS then quarantines it, and Gatekeeper blocks it.

**What macOS asks for.**

- Once: the login password, because "orca-nq-key-helper" wants to use "orca Safe Storage". Choose
  **Always Allow**. Orca opens after you answer. See [The keychain prompt](#the-keychain-prompt).
- After each update: any privacy permission you use with Orca (Accessibility, Screen Recording, folders) again. If the
  switch is on but does not work, turn it off and on.

If macOS says Terminal or bash was prevented from modifying apps, allow it under System Settings >
Privacy & Security > App Management, then run `update`.

### The keychain prompt

Orca's saved secrets are sealed with a key in the macOS keychain. macOS allows one exact program to
read it, and every nq build is a new program. So a small program that never changes,
`orca-nq-key-helper`, reads the key and gives it to processes started from an nq build of Orca that
this repository's release workflow made. You approve that program once. It checks which program file
asks, not what the program does, so it does not protect against something that already runs as you
and starts Orca to do its work (neither does macOS today). [How it works and what it protects
against](key-helper/DESIGN.md).

- `orca-nq install` and `update` set it up in `~/.orca-nq/key-helper`, with a launchd job of its own.
  `orca-nq status` shows whether it is on.
- Without it, or if you press **Deny**, Orca asks for the key itself after each update, as before.
  If you deny that too, Orca cannot read its saved secrets in that session. It keeps them encrypted
  on disk and asks again the next time it starts.
- On an account that never ran Orca, the prompt comes at the second start: the first one makes the key.
- `orca-nq official` removes it. The keychain item and your secrets stay. In Terminal it offers to take
  the helper's approval out of the item as well; say yes unless you will come back to nq soon.
- If a bad build was ever vouched, deleting the helper is not enough: see
  [Recovery](key-helper/DESIGN.md#no-signing-key).

### It replaces the official app

The fork keeps upstream's name and bundle id, so it uses the same settings, paired servers, bots
(`~/Library/Application Support/orca`, `~/.orca`) and keychain item. That is why it replaces
`/Applications/Orca.app`:

- A second app with its own data would start empty: every server would need pairing again, and its
  keychain key could not open the existing secrets.
- A second app with the same data is safe but useless. Orca holds a lock on its data folder, so the
  second one hands over to the first and exits.

You can tell the fork by its version: **Orca > About** and **Settings > Updates** show `1.4.315+nq.2`.
Before it first replaces an official app, the script clones both data folders to
`~/.orca-nq/data-backup-<date>` (APFS clones, so they take almost no space). `official` leaves your
data where it is. It installs the newest official release, which is never older than the fork's base.

### Updates

The official updater is off in nq builds (`patches/mac/0001`), including **Check for Updates**, which
answers with the command above. Its feed is hard-coded to stablyai/orca, and versions compare
without their `+nq.<n>` part. So it would never offer nq.2 to nq.1, and would offer the official
1.4.316 to 1.4.315+nq.1. The build also ships no `app-update.yml`.

### Signing

The app is ad-hoc signed: macOS identifies it by the hash of that exact build and by no developer.

| | Ad hoc (now) | With a Developer ID |
| --- | --- | --- |
| First launch | Works when installed by the script. Blocked when downloaded in a browser. | Works either way. |
| In-app updates | Impossible. Squirrel.Mac accepts an update only if it meets the running app's designated requirement, which here is one exact build. | Possible, after also pointing the feed at this repo and giving nq builds versions that sort. |
| Keychain | Asked once, by the [key helper](#the-keychain-prompt). | Asked once, when you switch from the official app. |
| Privacy permissions | Asked again after every update. | Asked once, when you switch from the official app. |

A Developer ID needs an Apple Developer Program membership (99 USD a year) and these repository
secrets, under upstream's names: `MAC_CERTS` (the Developer ID Application `.p12`, base64),
`MAC_CERTS_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. In the build,
`scripts/nq-mac-builder.config.cjs` would drop `identity: '-'` and turn on hardened runtime and
notarization. The fork has none of these secrets, and the build refuses to start with upstream's
signing variables set.

### How it is built

`nq-mac-app.yml` takes the newest fork release, checks out the patches that release was built from,
and builds each architecture in `MAC_ARCHES` on its own macOS runner. It launches the zipped app, checks the version,
the signature, that **Check for Updates** stays off and that a [plugin page](#plugin-pages) opens, then
attaches it. On a clean Mac runner it
then runs the commands above against the published files.

A failure opens or updates one issue labelled `nq-mac-failure`. It names each failed job and step, and
each job that got no GitHub machine, with the run's attempt. The server release stays published,
and each hourly run retries for 12 hours. After that, run the workflow with `force`. PRs that touch
the Mac files get the same build without publishing.

Macs take `orca-nq.sh` from `nq/automation` by themselves after each update. So those PRs also run
`scripts/nq-mac-updater-test.sh` on a Mac runner, against a fake GitHub and a stand-in app: two runs
that wait for the same quit, a release that appears during the wait, and an Orca that does not answer.
The `verify-release` job runs `scripts/nq-mac-lifecycle.sh` on the newest published app: it installs
with the published script, then updates and goes back to the official app with the PR's. Only `pr-check`
is required, so wait for both before you merge a change to that script.

Every Mac build first rebuilds the key helper from source and stops if the bytes differ from
`key-helper/dist`. After the build, the `vouch` job reads the app's cdhash and the zip's checksum from
the published zip itself, has GitHub sign both, and attaches the result as
`orca-nq-macos-<arch>.voucher.json`. The key helper accepts only builds with such a voucher from this
workflow on `nq/automation`, and `plan` builds only releases whose patches `nq/automation` contains. If the job fails, the app works and macOS asks as before. The signatures
are public: GitHub lists them under the repository's attestations, and Sigstore logs them for good.

The build sets none of upstream's telemetry, diagnostics or release variables, so the app sends no
telemetry. The server it deploys to SSH hosts covers Linux x64 and arm64 (glibc 2.28 or newer) and
the Mac's own architecture. Alpine, older Linux and Windows hosts need the official app.

## Updates reach every computer

A new release of this fork, of Bot Fleet (`michalchmura/orca-bot-inbox`) or of Ensemble
(`michalchmura/orca-ensemble`) reaches every computer within about 5 minutes, and each installs it at
the first moment that interrupts no work.

**How they hear about it.** Every computer asks GitHub itself, every 5 minutes: the servers with the
[`orca-nq-update`](#servers-follow-new-releases-by-themselves) timer, the Mac with its
[LaunchAgent](#install-update-go-back). An Orca release costs one request to `github.com` that only
follows a redirect (no API limit, no login); a plugin costs the `git ls-remote` that
`orca plugin update` does anyway. Nothing has to reach in: the servers sit behind NAT, so a webhook or
a notice pushed from GitHub Actions would need a relay that can fail on its own. Polling has no part
that can be down. The Mac app of a release is attached about 40 minutes after its server files, so
Macs see it that much later.

| | Orca | Plugins |
| --- | --- | --- |
| Server | Installs once no agent is in the middle of a turn, at most 24 hours later ([details](#servers-follow-new-releases-by-themselves)). | Updated at once when the new version asks for nothing new. |
| Mac | Downloaded at once. Orca shows the notice below, and the app is replaced when Orca quits. | The same, while Orca is open: for the Mac and for each paired server. |

The new version of a plugin starts at once, while the old worker finishes the requests it already
took, for at most five minutes (patch 0023). Hosts without that patch restart the worker at once.

**The notice on the Mac** (patch mac/0003). When a new version is downloaded, Orca shows a card with
three choices:

- **Restart when safe**, chosen by itself after a 10-second countdown. Orca waits until no agent on
  this Mac is in the middle of a turn, then quits. The updater replaces the app and opens it again.
- **Restart now**: the same, without waiting.
- **Dismiss**: no restart for this version. Orca asks again for the next one, or at the next start.

Quitting keeps terminals running, as Cmd-Q does. If you quit Orca yourself, the new version is
installed then, as before.

**New access is never approved by itself.** A plugin update that asks for more access (new
capabilities, a higher execution level, new commands, shortcuts or panels) or comes from another
repository stays uninstalled; the running version keeps running. On the Mac, Orca shows a card for
it: "Bot Fleet 0.17.0 asks for more access", where it is installed, what it adds, and
**Approve & update** or **Not now**. Approving updates it on that computer or server with exactly the
fingerprint shown. **Not now** asks again at the next start. On a server, `status` lists it with the
command to approve it there.

## Server plugin panels in the window

Patch 0006. It needs a fork build on both sides: the [Mac app](#mac-app) and the server. The plugin
must be installed on both too: the Mac's copy provides the sidebar tab, the server's copy the page.

When a workspace or bot of a paired server has the focus, the plugin's tab shows the server's panel
under a line Orca draws: "Running on nq-spark-2". A local workspace shows the Mac's own copy again.
Moving between workspaces of one server keeps the page and tells it about the new one. A file of
that server whose editor opts in is edited by the server's copy of the editor, in a normal tab.

| The line says | What you see below it |
| --- | --- |
| Running on X, version A. This computer has B. | The server's panel. Versions may differ. |
| Not connected to X. Trying again… | The page stays, with what you typed, and goes on when X answers. |
| X does not have this plugin / it is turned off / it has an older version | The Mac's own copy, as without this patch. |
| The Orca on X cannot show its plugins here | The Mac's own copy. X runs official Orca or a fork build without 0006. |

With the official Mac app nothing changes: use the [browser route](#server-plugin-panels-on-the-desktop).

### Opt a plugin in

Put `<meta name="orca-paired-server" content="1">` in the first 4096 characters of the panel's or
editor's HTML. It is not a manifest field because official Orca refuses manifests with unknown
fields. The page must be one self-contained HTML file: other files of the plugin are not served.
Panels with `ui: "components"` are not supported.

- `<meta name="orca-server" content="nq-spark-2">` is added to the page, so it can tell where it runs.
- `workspace.readContext` and `workspace.changed` give the server's workspace the Mac shows.
- The worker's `orca.panels.handle` context has `panel.viewer.workspaceId`, that workspace's id.
- `editor.open` and `terminal.focus` work from the page and show the server's file or tab in the
  Mac's window, if the plugin has `workspace:write` on the server.

### How it stays safe

- **Transport:** the paired server's existing authenticated connection (`plugins.pairedFrame.*`).
  Nothing listens on loopback and there is no link. Only servers you paired are asked, never a
  teammate's shared agent, and only for a plugin whose local copy opts in.
- **Page:** it runs in the same isolated guest as local panels: its own process, no network, no
  permissions, no downloads. Each server and plugin has its own partition, apart from the Mac's copy.
  The page is kept in memory, and what it stores is cleared at each app start.
- **Calls:** main routes them by session token. A server's page has no token of the Mac's plugin
  host, so it can only reach the server's, with the permissions approved there. Methods that need
  your click (`shell.openExternal`, `files.saveAs`) are refused.
- **Server side:** the plugin session's token stays on the server. Only the device that opened a
  page can call through it. Teammates of a bot you share are refused, as for all plugin methods.
- **Opening files:** the Mac opens a file only in the workspace of that server you are looking at.

## Plugin pages

Patch 0008. A plugin declares its pages in `orca-pages.json`, next to `orca-plugin.json`:

```json
{
  "pages": [
    { "id": "home", "title": "Fleet", "icon": "bot", "entry": "src/page.ts", "whenHidden": "keep" }
  ]
}
```

An entry has the shape and rules of one in `contributes.panels`. Its `id` must differ from the
plugin's panel ids. The plugin needs manifest format 2 with `sandboxed-ui` or `trusted-worker`,
because only then does its approval always cover the page's code. It is a file of its own because
official Orca refuses a manifest with a field it does not know, but ignores a file it does not know.
So `engines.orca` stays as it is. A page that breaks a rule, or whose file is missing or named in
another case, is left out and the plugin still loads; `orca plugin validate` says why. The patch
brings a sample, `examples/plugins/hello-page`.

Official Orca has full pages since v1.4.330: one per plugin, as a panel with `"placement": "page"` in the
manifest (stablyai/orca#102224). Such a page works here as well. A page from `orca-pages.json` becomes the same kind
of page, so both look and behave alike. The file stays useful for what the manifest cannot do: it does not raise
`engines.orca`, it takes up to eight pages, and only there can a page keep the workspace list. Do not declare one
page in both places with the same id: then the one in the file is left out.

With `"workspaceList": "keep"` a page leaves the workspace list beside it, as you have it: collapsed,
resized, and a click on a workspace or a session opens it. Without the field, or with `"hide"`, the
list is hidden while the page is open. The list was always beside pages when the rail is off.

Builds up to v1.4.324-nq.3 have pages but not this field. They leave out a page that sets it, so a
plugin for both declares the page twice, with the same id: first with the field, then without it. An
older build takes the second entry, a newer one the first.

| | |
| --- | --- |
| Where it opens | In the main window, over everything right of the rail and above the status bar. Orca draws the title above it. Workspaces brings back what was open, and so does a restart with the page open. |
| Ways in | Its icon in the rail, or below Search when the rail is off; its name in the command palette; `orca plugin open <plugin-key> --panel <page id>`; Back and Forward. From Settings with unsaved changes Orca asks first. On a short rail, plugin pages fold into More before any of Orca's own, but the open page keeps its icon. A page named like one of Orca's own entries also shows its plugin's key. `orca plugin shot` takes a page only while Orca shows it. |
| Arrange | Drag an icon, press Alt with an arrow key, or right-click it. **Customize** and the page's own menu hide it and bring it back. |
| What it may do | What a panel of that plugin may do: same frame, permissions and API. |
| Updates | An update that adds a page, or turns a panel into one, asks for approval once, as for a new panel. The installed version keeps running until then. A plugin approved on an Orca without pages keeps running when that Orca gains them, and its page appears: the approval covered these exact files. |
| The plugin goes away | Turned off or removed: Orca goes back to the view before the page. Crashed: the page reloads by itself, and after three crashes in a minute it shows an error until you open it again. |
| While you work elsewhere | With `"whenHidden": "keep"` the page stays loaded. It gets no event when it is hidden or shown again. Official Orca closes every page you leave. |

A new Orca version can break the page while the patch still applies. `plugin-page-entry.test.tsx`
clicks through the real rail and shell before each release is built, and the Mac build opens the
sample's page in the packaged app.

## Plugin badges

Patch 0016. A plugin's worker sets one number for the plugin:

```js
if (orca.host.has('badge.set')) await orca.host.call('badge.set', { count: 3 }) // 0 clears it
```

It needs no capability and no manifest field, so the same plugin still loads in official Orca, where
`host.has` is `false`.

| | |
| --- | --- |
| On the rail | On the icon of the plugin's first [page](#plugin-pages) that is not hidden, as `3`, or `99+` above 99. With the rail off, on its icon below Search. When that page is folded into More, its row and More show it. Screen readers get the exact number. A plugin without a page counts on the Dock only. |
| On the Dock | Orca's unread workspaces plus the number of every plugin, `99+` above 99. Orca's part still needs **Unread count on Dock icon**, which is off by default. The plugins' part does not. |
| Cleared | When the plugin is turned off, removed or updated, when its worker crashes, and when Orca quits. The worker sends its number again each time it starts. |
| Kept | When the window reloads or closes, and when Orca stops an idle worker. |
| Paired servers | Only the copy of the plugin on this computer counts. On a server the call fails with `unavailable`, so nothing is shown or added twice. The local copy counts the items of all its servers itself. |
| Linux and Windows | The rail is the same. On Linux, docks that show Orca's own unread count show the sum. On Windows the Dock part does nothing. |

A plugin can only set its own number. Only its worker can: pages, panels and editors are refused.

## A plugin's own keys

Patch 0022; the first row below is upstream Orca since v1.4.317 ([#75418](https://github.com/stablyai/orca/pull/75418)), which replaced patch 0021. A plugin binds a key to one of its commands as before, in `contributes.keybindings`.

| | |
| --- | --- |
| Keys Orca's main process takes first | Cmd+N, Cmd+K, Cmd+P, Cmd+, and the others Orca handles before the page, except Force Reload and keys Orca leaves to the floating terminal or the page: a plugin's key on one of them now runs the plugin's command, from the window, a browser tab or a plugin's page, as it already did for keys the main process does not take. Orca's own action keeps its other keys (Create worktree keeps Cmd+Shift+N), and Settings > Shortcuts still changes or removes the plugin's key. Installing or updating such a plugin says which shortcut it replaces. |
| Only global commands | A command with `"when": "workspace"` leaves those keys to Orca, because the main process does not know whether a workspace is open. |
| Keyboard into its view | `orca plugin open <key> --panel <id> --focus` shows the panel or page and gives its frame the keyboard; the window stays where it is. A frame cannot take it by itself: focus moved by its own script leaves the keys with Orca. It fails with `not_focused` when the panel has no frame of its own (a components panel) or you moved on first. An Orca without the patch refuses the flag before it opens anything, so try once without it. |

Bot Fleet uses both: Cmd+N opens its page with the keyboard in the box for a new task.

## Opening a chat's files from a plugin

Patch 0025. A panel, page or custom editor opens a file of a chat attachment store with a click:

```js
if (orca.host.has('attachment.open')) {
  await orca.host.call('attachment.open', { hostId: 'runtime:<server>', path }) // or hostId: 'local'
}
```

| | |
| --- | --- |
| Which files | Only a committed file directly inside a chat attachment store (`…/agent-session-attachments/<upload id>/<name>`), read by that host's own store read, which refuses other paths, `..`, symlinks out and uploads still under way. Only pictures, PDF, HTML, Markdown, text, CSV and office documents; never programs, scripts, `.app`, `.command`, `.webloc`, `.desktop` or `.lnk`. At most 50 MB. |
| From a server | Read in ranges with `agentSessionAttachment.readTextChunk`, pinned to the server's runtime id, as Orca's chat previews read. Servers need no patch; one too old to send whole files is refused with a message. |
| Who may | A plugin with `workspace:read`, from a click or key press in its frame, in the desktop app only; at most three calls in 10 seconds. Each call is in the audit log with the host and the file name. |
| You decide | Before a plugin's first file Orca asks: "Bot Fleet wants to open report.pdf from nq-spark-2", with **Always allow chat files for this plugin**. Without that tick it asks again next time. Nothing is read before you agree; with Orca's window hidden nobody is asked and the call returns `consent-unavailable`. The choice is kept in Orca's settings and goes when the plugin is removed, as allowed web hosts do. |
| What opens | A private copy under Orca's data folder (`plugin-attachment-open`, folder 0700, file 0600), marked as downloaded on the Mac and Windows, opened by the default app. If the mark cannot be set, the call fails and nothing opens. HTML and SVG open in the browser, as a download would. Orca empties the folder when it starts. |

Limit: a server file over 50 MB is refused by the server's own read with "Attachment changed. Close it and try again.", which is its message for that case.

## Files in an agent's reply

Patch 0027. Orca writes a chat's stored files as `@<path>` tokens: `orca bot item comment --file`
copies the file into the chat attachment store and puts the token in the comment, and user messages
and agent mail draw the token as a file card. Agent replies now draw it too:

```text
I made the test PDF and attached it to the item.

@/home/me/.config/orca/agent-session-attachments/<upload id>/report.pdf
```

| | |
| --- | --- |
| Which paths | Only files directly in a chat attachment store (`…/agent-session-attachments/<upload id>/<name>`). Other `@/…` paths, tokens in code (also indented, fenced inside a quote or list, in an HTML block, `<pre>` or `<code>`, or in a hidden HTML comment) and a reply still being written stay text. Punctuation right after a path (`@<path>.`) stays text. A bold, italic or struck-through path becomes a card without the markers. Find counts the file once, by the name on its card, also in replies not drawn yet. |
| The picture | Images and PDFs (first page) of up to 10 MB, read through the chat's host with the store's own read, as the attachment preview reads; a paired server needs no patch. Nothing is read until the chat is shown, and these reads never wake an idle WSL host. Other files, larger ones, pictures with too many pixels and ones that fail to load, decode or draw keep the plain card. |
| A click | The same as any chat file card: Open file in Orca, Open with default app, Open Containing Folder. |

Bots learn the form from the `fleet-reporting` skill of Bot Fleet. A Mac without this patch shows the path as text, as before.

## Stop a command, or force a message through

Patch 0037. What happens to a message you send while a command runs, without this patch:

- In a bot's chat (**Steer**, the default there) Claude and Codex get it while the command keeps running in the
  background: Codex within seconds, Claude about 3 seconds after the command started at the earliest. Since v1.4.330
  Claude first finishes the text it is writing, and a tool that cannot go to the background, such as a connected one
  (stablyai/orca#100453).
- In other chats (**Queue follow-ups**, on by default) it waits as a card until the turn ends.
- The chat's Stop ends the whole turn and holds waiting cards back.

**Stop command** sits on the line of the command that is running. Claude ends the command's process group, and the
command's own children with it. For Codex, Orca ends the command's terminal and first leaves the agent a note, since
Codex itself would call the command failed. A command that you approved first can be ended too. The turn goes on in both. A command that ends by itself at that moment is no
error. If it cannot be stopped within a few seconds, the chat says so.

**Interrupt & send** saves the message as a waiting card first, puts that card first, and then interrupts the turn you
were looking at. So it arrives once, with its attachments, and a failure leaves it waiting instead of losing it. Other
cards keep their order behind it, also one that somebody is editing. If the turn has ended meanwhile, nothing is interrupted and the message goes as any
other. It is not offered while Codex works on a goal, which would go on in a new turn. The normal Send and its shortcuts
are unchanged, and while you have a draft the plain Stop stays beside it.

Codex's interrupt leaves commands running, so Orca also ends the one the turn is waiting on. That is a command of the
chat's own agent, started in that turn, with nothing started after it. A subagent's command, and a server that Codex
left running and then wrote or did something after, keep running. Codex does not say when it goes back to waiting, so a
command it has commented on since also keeps running; it is listed above the message box with a Stop of its own. In the
first seconds after Codex starts a server, it still counts as waiting on it. Of two commands that Codex runs side by side,
only the newest ends.

| | Claude, Codex | Other agents |
| --- | --- | --- |
| Server with this patch | Stop command, Interrupt & send | Stop turn |
| Older server, newer app | Stop turn; no Interrupt & send | Stop turn |
| Newer server, older app | As before | As before |

**Stop turn** is the chat's own Stop. The phone app does not have these buttons.

## Reading and opening messages

Patches 0009, 0010 and 0011. 0009 is a port of stablyai/orca#70590 and can go when a release has it.

```sh
orca agent read <id> --messages --limit 50 --json
orca agent read <id> --messages --limit 50 --before <nextBefore> --json   # until nextBefore is null
```

| Field | Patch | What it says |
| --- | --- | --- |
| `id` | 0009 | Stable and opaque, on every entry. `workspace.open` takes it. |
| `createdAt` | 0009 | Epoch milliseconds. Left out when Orca does not know. |
| `authorType` | 0009 | `bot`: the agent itself. `relay`: mail from another agent. `system`: Orca, such as an automation run. `human`: every other user message, also one Orca has no record of. |
| `typedInOrca` | 0011 | On `human` entries. `true` only when Orca recorded its user typing it in Orca. |
| `nextBefore` | 0011 | What `--before` takes for the next older page. A page can be short, or empty, and still have one. |

`typedInOrca` is `false` for messages from before Orca recorded it, the prompt a chat was launched
with, `orca agent send`, Slack, GitHub or Linear, people signed in to another account, and every user
message in a terminal agent's transcript.

**Mixed versions.** The server that runs the chat needs patches 0009 and 0011. Without them, a plain
read works as before and has none of the new fields. `--messages` and `--before` then fail with
`incompatible_runtime`, because an unpatched server ignores them and would answer with its newest
page. An older client sees only extra fields.

A plugin worker opens a chat with
`orca.host.call('workspace.open', { workspaceId, sessionId, messageId })`. The answer's `message` is
`shown` once the message is on screen, `not_found`, or `unknown` when Orca could not tell in time. It is
also `unknown` when another Orca window holds the chat or room (for a bot's chat that window jumps to the
message, but it does not report back), and for a removed group member's message that its room can't match.
An item that is loaded but has no row there, such as a subagent's tool call, is `unknown` too.
A tool call goes to the row that holds it, as Orca draws several together.
A message inside a collapsed turn opens the turn. A group member's session opens the group's room, at that
member's message. The message gets a short ring, except a step inside a turn in a room. The call can take
45 seconds.

A chat that did not open is an error. `unavailable` (`retryable`) means try again later, such as while its
paired computer is off. `action_failed` means the chat or its workspace is gone, and `not_permitted` that its
host refuses or is too old. While a computer is off, a deleted chat on it is `unavailable` too.

This needs the desktop app; the server does not need patch 0010. Official Orca refuses the new fields with
`invalid_params`. Check for that error, not for the number: from v1.4.329 on the patch calls itself host
API 1.12, because official Orca uses 1.11 for its WSL workspaces (stablyai/orca#91805). Up to
v1.4.326-nq.2 it was 1.11.

The other calls this fork adds moved up with it: `badge.set` from 1.12 to 1.13, `history.*` from 1.13 to
1.14, and `attachment.open` from 1.14 to 1.15. So `orca.api.minor` cannot tell them apart while some
computers still run an older build. `orca.host.has('badge.set')` can, on every build. Official Orca may
later use these numbers for something else too.

A plugin that calls one of these without `host.has` and allows Orca before v1.4.329 in `engines` now gets a
warning from `orca plugin validate`. It still installs and runs.

## Who answers a prompt

Upstream's own check since v1.4.320 (stablyai/orca#76673; before that, this fork's patch 0019). The computer
that runs the chat decides, by how the answer reached it:

| Answer from | Taken |
| --- | --- |
| Orca's window on that computer | yes |
| A paired desktop app, official or patched, of any version | yes |
| A paired phone, and the browser page | yes |
| A teammate the bot is shared with | yes, as before |
| The `orca` command line, scripts, agents, hooks and plugins | no: `Only a person using Orca desktop or mobile can answer agent session prompts`, and the prompt stays open |

Unchanged: a coordinator denies its worker's permission prompt with `orca orchestration deny`, and allows
it with `orca orchestration approve` only when the owner turned that on in Settings (off by default);
patch 0024 holds that approve to [the worker's own coordinator](#coordinators-that-approve).
Connected chat apps such as Slack pass on a person's answer.

A Mac needs that version only for chats that run on the Mac itself. For a server's chats, the server needs it.

## Who gives agents more access

Patches 0024 and 0029. The computer that runs the chat decides, by how the call reached it, as for [answers to a
prompt](#who-answers-a-prompt). Orca's window, a paired desktop app of any version, a paired phone
and the browser page may do everything below. The `orca` command line, scripts, agents and plugins
may only lower access: to Ask, or below what is set now. The agent's own settings may ask for
everything, so from there only Ask counts as lower.

| Change | From a program |
| --- | --- |
| A chat's permission mode (Ask, Accept edits, Approve for me, Full access, the agent's own settings) | lower only |
| The mode a new chat, terminal agent or fork starts with | not above what is set for that agent |
| Launch arguments for a new agent | refused: they can carry a permission flag |
| The mode of a new automation | not above what is set for that agent |
| The mode of a saved automation | lower only, also through another agent or cleared settings; checked again as the edit is saved, in case a person lowered it meanwhile |
| An automation's own launch arguments | refused; `--extra-agent-args` takes only model, effort and a few safe options |
| The permission for new chats and terminals, for all agents or one | Ask only |
| A project's source control actions (their agent, arguments and commands) | refused |
| Terminal arguments, command and environment of an agent | refused: they can carry a permission flag |
| A bot's mode | refused, as before for agents; plugins too now |

Message: `Only a person can give agents more access ... Nothing was changed. Lowering it to Ask works
from anywhere.` (code `invalid_argument`).

Not changed, on purpose: a worker starts in its coordinator's mode and never above it; a queued agent
switch never widens a chat; a launch that names no mode, and every scheduled or manual run of a saved
automation, starts as set; `orca terminal create --command` and the
other calls that take a whole command run what they are given, as a terminal does.
An agent may still change the prompt or schedule of an automation that a person gave more access.

### Coordinators that approve

With **Let coordinators approve worker permissions** on (off by default), `orca orchestration
approve` counts only when it comes from the coordinator of that worker: the chat or terminal that
started it, or the Run's coordinator. Never from the worker itself or another chat. A chat proves
who it is with its agent process's launch secret, which Orca's CLI sends along with the session id,
and a terminal with its launch token. The secret goes only to the computer the CLI talks to, never to
a paired server, and is masked in logs.

Limit: a process of the same OS user that reads another process's environment or Orca's data folder
can still pose as the coordinator. Only a person's answer is a hard boundary.

A coordinator whose tools run in a process several chats share (Hermes, Antigravity) has no launch
secret of its own to send, so its approve is refused and the prompt waits for the person.

## What an open prompt asks

Patch 0020. While an approval or question is open (`pending: true`), its entry in `orca agent read
--json` has a `prompt`. The fields from before keep their meaning. The server that runs the chat needs the
patch; without it, `prompt` is missing.

| Field of `prompt` | What it says |
| --- | --- |
| `title`, `tool` | The card's heading and the tool, for approvals |
| `description` | The request's own message, such as an MCP server's, or what the agent says the command does |
| `reason`, `path` | Why it needs an answer, and the path that needs access |
| `detail` | The command or other tool input; JSON when the tool takes several fields |
| `plan`, `url` | The plan to approve, or the page to open |
| `options` | An approval's choices: `label`, and where known `description`, `preview` and `intent` (`allow_once`, `allow_always`, `reject_once`, `reject_always`) |
| `questions` | A question prompt's questions: `question`, `header`, `multiSelect`, `freeText` when typed text is taken too, and `options` as above |
| `shortened` | `true` when a text was cut. It then ends in `…`. One text has at most 16,000 characters, one prompt 64,000. |

It is for showing only: it has no ids of the choices, and [a person answers](#who-answers-a-prompt).

Orca's own dispatch tokens (`dcap_...`) are masked in all these texts and in the entry's `text`, as in
worker approvals. Nothing else is: an API key, password or private address in a command or plan is shown as
it is. The same people and programs can read it as before, and they could already read the whole chat.

Terminal agents have no `prompt`, because Orca reads their transcript file.

## Sending files to a bot

Patch 0012.

```sh
# A bot on this computer
orca orchestration send --to bot:<name> --chat new --type handoff --from <name> \
  --subject <text> --body <text> --file <path> --json
# A bot on a paired server, from a plugin or script
orca orchestration send --on <server> --no-reply --to bot:<name> --chat new --type handoff \
  --from <name> --subject <text> --body <text> --file <path> --json
```

Both take `--item <n>` instead of `--chat new`, and `--file` more than once. Images reach the bot as
images, other files as `@path` in the text. The limits are Orca's own: 20 images, 10 other files, 50 MB
for each file.

| Part | What it does |
| --- | --- |
| `--on <server>` | Reads the files on this computer and uploads them. `--environment` still reads them on the server. |
| `--no-reply` | For a sender with no terminal or chat. It takes `--type handoff` and `--type status`. The bot is offered no reply, and one it writes is refused. |
| `--retry-request <id>` | The same id again does not deliver the message twice. |

When a send fails, no message is left without its files. Orca's own cleanup deletes the files. It runs
every six hours and takes files that are older than one hour.

**Mixed versions.** With `--on`, both this computer and the server need the patch for `--chat new` and
`--no-reply`. An unpatched server gives `server_mail_unsupported` and nothing is sent. An Orca that is too
old for any files used to get the text without them; now that send is refused too.

## A Claude account for one bot

Patches 0013 and 0033. They do nothing until a bot is given an account. Run these on the computer the bot runs on:

```sh
orca account list --agent claude                                # the saved accounts
orca bot set --bot Azoreanian --claude-account me@example.com   # an id, email or label
orca bot set --bot Azoreanian --claude-account system           # that computer's own sign-in
orca bot set --bot Azoreanian --claude-account none             # follow the selected account again
orca bot list                                                   # shows "Claude account:" per bot
```

It never changes the selected account or another bot, and `orca account select` does not move the bot.
Teammates of a shared bot neither see nor change it. An account that is not signed in is refused.

**What runs on it:** the bot's chats, its automation runs, the workers it starts in any worktree or
project, the workers those start, and agents it starts with `orca agent launch` or
`orca worktree create --agent claude`. A follow-up keeps a worker on its bot's account, whoever sends
it. Chats and terminals you open yourself in the bot's home, or in a worktree the bot created, use it
too. Only Claude is affected; its Codex agents are not.

**When a change takes effect**

| | Moves |
| --- | --- |
| New chats, workers and automation runs | At once. |
| Open chats and existing workers | With the next message they get after finishing their work, background tasks included. A working agent is never stopped. A message sent while it works is still handled on the old account. A server restart in between changes nothing. |
| Terminals that are already open | Not at all. Open a new one. |

The conversation continues on the new account, because the saved accounts of a computer share their
history folder. If a chat's history cannot be read there, the chat refuses with "This chat's history is
in another Claude account". Start a new chat, or set the old account again.

**When the account cannot run** (patch 0033). It is the bot's preferred account, not its only one. This
needs *Settings > AI Provider Accounts > Switch accounts automatically* on the bot's computer. Only a
person can turn that on, in the desktop app.

| The bot's own account | What happens |
| --- | --- |
| At its limit | The same work goes on with the next saved Claude account that has room, in the order and without the paused accounts of those settings. The bot's other chats, runs and workers follow with their next message. |
| Signed out or removed | The next message starts on the next account. |
| Has room again, or is signed in again | New turns go back to it. A turn that is running stays where it is. A new sign-in is noticed within about 30 seconds. |
| No account has room | The chat says "All saved Claude accounts are out of usage" and goes on with the first one that resets. |

Each chat shows a line when it moves ("Moved to ..."), and `orca bot list` shows "now on ...". The
selected account and the other bots stay where they are, and a restart of the server keeps the state.

With automatic switching off, the bot stops with its own account: at its limit it waits for the reset,
and once it is signed out or removed every start is refused with "This bot's own Claude account is signed
out or was removed", and nothing retries by itself.

**Refused, because the account could not be kept**

- A Claude worker in a terminal, and a Claude terminal the bot opens in a workspace that is not its own.
  Chats there work. `claude` typed in a plain terminal the bot opened does use its account.
- A Claude worker on another server (`worker-start --on`): the account is saved on this computer.
- Claude in WSL.

**Not covered**

- A Claude terminal the bot has open: at the limit it stays on its account. A new one starts on the
  account in use.
- Agents a bot starts on another server with `--environment`. They use that server's account.
- Agents a bot started without a task, in a worktree it did not create, before any bot had an account.
  Its workers from before do move.
- An API key or gateway set in the shell or in Orca's agent settings wins over every saved account, as
  it always does.
- If you delete the bot, its workers follow the selected account again.
- Automatic switching can still pick the same account for the rest of the computer.

**Official Orca.** An official Mac app works with such a server and shows the refusal text. An official
server opens the bot normally but ignores the account and forgets it, so after going back to a fork
server, set it again.

`worker-start --account`, which stablyai/orca#59965 adds, is not part of this patch.


## Codex after Claude

Patches 0034 to 0036. They do nothing until a bot has a list. Run this on the computer the bot runs on:

```sh
orca bot set --bot Azoreanian --claude-account me@example.com --fallback codex   # its own account first
orca bot set --bot Dev --fallback codex            # the selected account first
orca bot set --bot Dev --fallback codex,gemini     # more agents, in order
orca bot set --bot Dev --fallback none             # never another agent
orca bot show --bot Dev                            # the list, and the last move
```

A bot without a setting follows the list in *Settings > Agents > Fallback agents*, which is empty at
first. That list has no command.

| | What happens |
| --- | --- |
| Claude account at its limit | The next saved Claude account goes on, as [above](#a-claude-account-for-one-bot). |
| No Claude account has room | The same chat goes on with Codex and keeps its history. The chat says so. |
| Next turns | They stay on Codex while Claude is spent, without trying Claude first. |
| Claude has room again | The next new turn goes back to Claude, on the bot's own account. The chat says so. |
| Nothing has room | The chat names the time of the earliest reset and goes on by itself with whichever resets first. |

A turn is never moved while it runs. A chat you moved to another agent yourself stays there, and a
message in which you picked an agent never moves.

**Workers.** A worker a bot starts uses the bot's list, unless `worker-start` names one with
`--fallback-agent`. Its other Claude accounts go first too. Then Orca stops it and starts the same task
on Codex in the same workspace. The coordinator gets a status with the new Dispatch, and `worker_done`
comes from there. A worker started with `--model`, `--terminal` or `--on` never changes its agent, only its
Claude account.

**With automatic account switching off** the other Claude accounts are not tried. A limit then leads
straight to Codex.

**Every Claude account signed out.** For a bot with an account of its own, the message that finds out is
refused with the reason and the next one goes to Codex. After a new sign-in the chat returns within
about 30 seconds. A bot that follows the selected account goes to Codex only at a limit.

**Not covered.** A bot's Look around and Tidy up runs and a paused bot never change agent.

## Shortcuts to get back to a screen

Patch 0014. The keys are Mac defaults. On Windows and Linux show/hide has no default key, and
Back/Forward keep upstream's keys.

| Key | What it does |
| --- | --- |
| Cmd+\` | Orca in front: hides it and returns to the previous app. Otherwise: brings back the window you used last, also when it was hidden, minimized or on another Space. Works in every app. |
| Cmd+[ (also Cmd+Option+Left) | Goes to the screen you viewed before. |
| Cmd+] (also Cmd+Option+Right) | Goes forward again. |

**What a step remembers:** workspace, tab, the tabs shown in the other splits, which split had the
focus, both sidebars, the right panel's tab and the open item of a bot. Settings, Mobile, plugin pages
and the other pages are steps too.

**What makes a step:** staying for 0.4 seconds on another tab, workspace or page, or on something else
opened inside one (patch 0017): a bot's item, panel tab, settings page or connector, a Settings section,
a tab of Tasks, Skills or Plugins, a skill, an artifact or a plugin's details. Typing, scrolling, folding
and opening or closing a sidebar are not steps. Closed tabs and deleted workspaces are skipped.

**What it does not bring back:** a split you closed or resized since, a project or saved view opened
inside Linear's tasks, and an older scroll position of the same chat or file. Each tab keeps only its latest one, as before.

**Where it is stored:** the last 50 steps, in the `orca.screenHistory` entry of the app's localStorage
on this computer. It holds ids, no titles or chat text.

**Keys that now do something else on Mac.** Orca takes Cmd+[ and Cmd+] before these get them:

| Was | Use instead |
| --- | --- |
| Focus the previous or next terminal pane | Ctrl+Cmd+[ and Ctrl+Cmd+], set as the new Mac defaults |
| Back and forward in a browser tab | The arrows in its toolbar, or set another key under **Browser** |
| **Back to Items** in a bot's panel | Esc, or set another key under **Bots** |
| Back on a plugin's page in **Plugins** | Option+Left |
| Outdent and indent in the code editor | Shift+Tab and Tab |

Removing Cmd+[ from **Worktree history back** gives it back to all of them. A key you had already set
for something else keeps its meaning: the new default gives way.

Cmd+\` is also how macOS switches between windows of one app. While Orca runs, it takes that key from
every app. If the system refuses a key, the shortcut's row in Settings says so.

**Compared with iTerm2's** "Show/hide all windows with a system-wide hotkey": the same, except that
iTerm2 does not hide a full-screen window but switches to the previous app, and opens a new window when
it has none. Orca hides in both cases and reopens its main window.

## Project icons for pages

Patch 0015. `orca repo list --icons --json` adds `icon` to each row of `result.repos`; add
`--environment <server>` for a paired server.

| `icon.type` | Other fields |
| --- | --- |
| `image` | `dataUrl`: PNG, JPEG, WebP, GIF or ICO, at most 64 KiB. Covers uploads, pictures from the repo, website icons and GitHub avatars. |
| `emoji` | `emoji` |
| `drawing` | `name`, `color`, `svg`. The SVG draws in `currentColor`. |
| `letters` | `text`, `color`. Also what a project without a chosen icon shows. |

A `color` is `#rrggbb`, or `null` for the page's own text color. Escape `emoji` and `text`: users choose
them. `icon` holds no address or path, but the rest of the row still does, as before: use `icon` for
display, not `repoIcon`.

**When there is no `icon`**, show your own fallback. The picture could not be read or is too large, or
the server is too old to send it. A headless server cannot shrink pictures, so there a picture over
64 KiB has no `icon`.

**Mixed versions.** Only the CLI needs the patch. An Orca CLI without it refuses `--icons` with
`invalid_argument`; run the command without the flag then. It is a flag because pictures make the
output much larger and may be downloaded first, and agents run the plain command often.

### Steps inside a plugin page

Orca cannot see what is open inside a plugin's page, so the page says so (patch 0017, host API 1.14). This
works for HTML pages and sidebar panels, also when a paired server supplies them. Panels built from
components do not have it.

```js
const canStep = orca.host.has('history.push') // false in official Orca: do nothing

// The person opened a card:
orca.host.call('history.push', { state: { item: 84 }, title: 'Item 84' }).catch(() => {})
// A filter of the same view changed, so change the current step instead of adding one:
orca.host.call('history.replace', { state: { item: 84, tab: 'log' }, title: 'Item 84' }).catch(() => {})

// Back or Forward reached one of this page's steps; null is the page's first view.
orca.on('history.restore', ({ step }) => show(step ? step.state : null))
// Once at start: the step to show when Back, Forward or a restart opened the page, else null.
orca.host.call('history.read').then(({ step }) => step && show(step.state))
```

- `state` is any JSON up to 2048 bytes, `title` up to 120 characters. Orca saves both in plain text on the
  computer, so use ids, never secrets or message text.
- Do not push while showing a restored step: that would drop Forward.
- More than 10 pushes in 10 seconds fail with `rate_limited`, and calls from a hidden page with
  `unavailable`. Ignore both; the page goes on.
- A page reads and changes only its own steps. Back after its first step leaves the page.

The sample plugin `examples/plugins/hello-page` in the patched source has a working
example.

## Links in a chat

Patch 0018. No plugin can change how a chat message looks, so this is a patch.

A link becomes a pill in chat replies, user messages, item text and comments, and questions and notes on
items. Each pill is one line of one height on the text's baseline: its state's icon, a short reference,
the title, and the state in words. A long title ends in an ellipsis, the state word never does, and a pill
is never wider than the message. The full project name and the rest are in the card that hover or focus
opens. A click opens the same thing as before.

| Link | Example | Reference | State |
| --- | --- | --- | --- |
| GitHub issue or pull request | any web address | `#123`, or `repo#123` for another project | as GitHub shows it |
| GitLab issue or merge request | any web address | `!43` or `#12`, or `project!43` | as GitLab shows it |
| Bare number | `#123`, `!43` | the same | the same, once read |
| Agent or chat | `orca_session_id:<id>`, `dispatch:ctx_<id>`, `chat:<session uuid>` | the bot's picture, else the agent's icon | working, done, needs you, and the rest the sidebar shows |
| Bot | `orca://bot/<bot id>` | its picture | the same |
| Bot item | `[words](item:100)`, `orca://bot/<bot id>?botItem=100` | `#100` | planned, in progress, waiting, needs you, done, canceled |
| One comment on an item | `[words](item:100#e1503)` | `#100` | the item's |
| One message in a chat | `[words](chat:<session uuid>#<message id>)` | the chat's | none |
| Workspace | `worktree:<repo id>::<path>`, `folder:<id>` (`orca worktree current --json` prints the id) | its name | the sidebar's |

### State colors

Pills, their cards and the item link chips draw states as GitHub and GitLab do. Values are light / dark.
CI is a separate small mark (check, cross, dot) after the state word and never changes the state's color.

| Forge | State | Icon | Color |
| --- | --- | --- | --- |
| GitHub | open pull request, open issue | `git-pull-request`, `issue-opened` | `#1a7f37` / `#3fb950` |
| GitHub | merged, issue closed as completed | `git-merge`, `issue-closed` | `#8250df` / `#ab7df8` |
| GitHub | closed pull request | `git-pull-request-closed` | `#d1242f` / `#f85149` |
| GitHub | draft, issue not planned or duplicate | `git-pull-request-draft`, `skip` | `#59636e` / `#9198a1` |
| GitLab | open merge request, open issue | `merge-request`, `issue-open-m` | `#0d8070` / `#35b597` |
| GitLab | merged, closed issue | `merge`, `issue-close` | `#1f73ca` / `#64a7e9` |
| GitLab | closed merge request | `merge-request-close` | `#de1d4b` / `#fc7988` |
| GitLab | draft merge request | `merge-request` | `#c74816` / `#fb8017` |
| Both | not known | the type's open icon | `#59636e` / `#9198a1` |

Sources: `@primer/primitives` 11.10.1 and `@primer/octicons` 19.44.0 for GitHub; `@gitlab/ui` 147.1.1
tokens, `@gitlab/svgs` 3.177.0 and GitLab's `status_badge.vue` for GitLab. All are MIT licensed. GitLab
shows a merged merge request blue, not purple. GitLab's own Draft badge (orange) sits behind a flag that is
off by default; elsewhere GitLab shows a draft as open, with "Draft:" in its title. The pill shows Draft in
orange and leaves "Draft:" out of the title.

- A link keeps the words it was given as its title. A bare address, or words such as `PR #12`, show the
  real title. Copying a message gives the link's own text, not what the pill adds.
- `orca bot item show 100` prints the event ids, and `orca agent read <id> --messages --json` the message
  ids. A message id is used exactly as written: do not decode a `%3A` in it.
- Links mean the computer the chat runs on.
- Code, and links to hosts Orca does not know, stay as they are.

**Bare numbers.** `#12` and `!43` become links only when their project is certain: in a chat whose
workspace is a checkout of a gitlab.com project (`origin` only, not a fork's `upstream`), and where the
same message gives one full address with that number. A number two projects of the message share stays
text. So does any number in a bot's chat without such an address. A bare number shows as a pill once it is
read, and as a plain link until then. GitHub projects keep upstream's own `#123` links. In a chat that runs in a folder, such as a bot's,
`owner/repo#123` links too when it names a project your `gh` or `glab` account can reach, read from
`gh api user/repos` and `glab api projects?membership=true` every 15 minutes (patch 0026). A path on both
forges stays text. A bot should still write the full address, which every Orca with these pills shows. In a bot's chat, a bare `!43` goes to the bot's project: the one gitlab.com project all of its live workspaces check out (by the bot stamp Orca puts on each workspace it makes), while `glab` can reach it (patch 0028). A bare `#12` there stays text, as bot items use that form.

**How fresh.** Only pills in view in a visible window are read, two at a time for all chats, through the
`gh` and `glab` sign-in of the chat's computer, and only for a host one of its projects uses. A pill in
view is read again every minute while it can still change, more slowly when many are in view (about ten
reads a minute in all), every ten minutes once closed, and never again once merged. Coming back into view
reads it at once if its answer is older than that.

**When a read fails** (signed out of GitHub or GitLab, offline, private, deleted): the pill shows its
type's icon in grey and no state word, still opens, and is asked again after five minutes or on hover.
Its card says "Preview unavailable" with Retry. A state no read has confirmed for ten minutes (twenty once
closed) turns grey too, so an old "Open" never stays green. Agents, bots and workspaces cost no request.

**Mixed versions.** A paired server without the patch works. It then leaves out the pipeline and the review
state, and adds the GitLab projects it looked up to its recent projects. Official Orca shows `item:100#e1503`
and `chat:` links as plain words. A comment link in a message that goes out to Slack or another app becomes
a link to its item; other Orca links go out as they were written.

**Left out.** The phone app (its own React Native renderer; the fork does not build it). GitHub and GitLab
comment threads, Linear and Jira text, plugin pages, automation output and terminal links, which use other
renderers. The "Opened orca#3" row keeps its own look, with the same colors for GitHub. Self-hosted GitLab
bare numbers, since Orca cannot be sure a host is GitLab; full links to it are pills.

## Server plugin panels on the desktop

Patch 0003, for the official Mac app. The official desktop app draws panels, custom editors and
status items only for plugins installed on the desktop itself: its frames load from local files over
IPC (`orca-plugin-frame://`), and the web client turns plugins off. This patch uses what that app
already does instead: it forwards a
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

1. Install a fork release on the server that includes patch 0003. The Mac can run the official app.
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

- **Custom editors**: they open files from the desktop's editor, so `orca plugin open --editor` on a
  fork server refuses with that reason. The fork's Mac app [shows them](#server-plugin-panels-in-the-window).
- **A server plugin's status items in the Mac's status bar**: nobody has written that patch. The real
  fix belongs upstream (#52269, #30852, #37788).
- **Theme and workspace context**: the tab follows the browser's light or dark preference with
  no Orca design tokens, so panels fall back to their own colours. A panel that reads "the current
  workspace" has none in a tab. Panels built as TSX components (`ui: "components"`) need the
  desktop app.
- Checked with headless Chromium on Linux against a throwaway fork server: the fixture panel and
  michalchmura.ensemble 0.5.28 render and talk to their workers. Not yet checked in Safari, and
  the Mac's Cmd-click forward is upstream's existing port-forward routing, not exercised from a
  Mac in this change.

## Updating the patches

**When.** Refit the patches when upstream releases and the sync then fails with an `nq-sync-failure`
issue, which names every patch that does not apply on the new release. Do not refit for upstream `main`.
On 25 December a fit of `main` held for 20 minutes, and v1.4.323 was cut from an older commit that no
fit matched, so it needed its own anyway. Until the refit is merged, computers stay on the last release.

**How.** `scripts/nq-refit.sh` rebases the series. It needs git, Python 3 and a clone of upstream:

```sh
git clone https://github.com/stablyai/orca && cd orca
nq=../path/to/nq/automation                       # a branch from nq/automation, checked out elsewhere
pnpm install                                      # for the formatter, which saves many conflicts
$nq/scripts/nq-refit.sh start v1.4.323 v1.4.324   # from the release the patches fit to the new one
# where it stops, edit the files it names (MAIN is upstream, PATCH is ours), then:
$nq/scripts/nq-refit.sh go
pnpm install && pnpm tc:node && pnpm tc:web && pnpm tc:cli
# commit each repair into its patch: git commit --fixup <commit>, git rebase -i --autosquash v1.4.324
# then the test files that the patches touch, and the builds:
pnpm run build:cli && pnpm run build:electron-vite && pnpm run verify:built-skills-cli
$nq/scripts/nq-refit.sh export                    # writes patches/ on the nq/automation branch
```

- Upstream often moves files. The script moves our imports along and stops only where both sides changed
  the same lines. The type checks find the rest, such as a method that moved to another class.
- `export` leaves one version of each patch: it folds the stand-ins in `main-only/`. It says `REMOVED`
  for a patch that no commit has. Check that upstream really has that change, and take its row out of
  the table.
- Open a PR into `nq/automation`. Once it is merged, the next hourly sync makes the release, or run the
  workflow by hand. A change to `patches/mac/` also needs a Mac runner.

One failed patch that shares a file with an earlier one may fail only because of that one.

`--full-index` writes full blob hashes. The sync fetches upstream main without file contents, and from
a short hash git cannot fetch the old version of a file that a 3-way merge needs: it stops with
`could not build fake ancestor`, even when the change would merge. `pr-check` refuses short hashes in
`patches/` and `patches/main-only/`. The sync fetches the release the same way. `pr-check` and the Mac
app's build fetch it whole but without history, where an old version is missing either way; so
`pr-check` is the stricter one there, and it does not check the hashes in `patches/mac/`.
A file that an earlier patch also changes can still fail like this on main, because upstream does not
have the version in between.

**Two sets.** The release gets `patches/*.patch`. Upstream main gets the same list, changed by two things
that never touch the release (`scripts/nq-main-patches.sh`):

- `patches/main-only/<number>-*.patch` stands in for the patch with that number, when main changed the
  code too much for one patch to fit both. One with a new number is added at the end, for upstream
  files the release does not have.
- `patches/upstream-merged` lists patches that main no longer needs, each with the upstream PR.

The Mac patches have the same: `patches/main-only/mac/`, and `mac/<file name>` in the list.

Stand-ins are no longer needed between releases. To make one all the same, apply the set for main on
upstream main, resolve the conflict, and export that one commit under the name of the patch it stands in for:

```sh
bash ../path/to/nq/automation/scripts/nq-main-patches.sh ../path/to/nq/automation/patches | xargs git am --3way
git format-patch --full-index -1 --start-number 12 --stdout <commit> > .../patches/main-only/0012-....patch
```

**The next release is cut from main**, so the release patches may not fit it. Then the sync, the
Mac app's build and `pr-check` use the set for main on it (`scripts/nq-apply-series.sh`), and that release
goes out without a change here. The next refit folds the stand-ins and drops the patches in
`upstream-merged`. A change to `main-only/` or `upstream-merged` does not
count in the series hash, so it makes no release by itself. Until they are folded, a change to a patch
that has a stand-in must be made in both.

**A release cut from an older commit.** Upstream often cuts a release from a commit some hours or days
old, and `patches/` may fit only newer code by then. So whenever the set for main fits and `patches/` has
changed, the sync saves which `nq/automation` commit fitted which upstream commit
(`scripts/nq-main-sets.sh`). When neither set fits a release, the newest saved set whose upstream commit is
in that release gets a try. It must pass all the usual checks, plus the web and CLI type checks; otherwise
the sync fails with its usual issue. The release notes say when a saved set was used.

- Each is a ref, `refs/nq-main-set/<upstream commit>`, not a tag: GitHub's `releases.atom` also lists plain
  tags and is only ten entries long, so tags would hide releases from the Mac installer. List them with
  `git ls-remote origin 'refs/nq-main-set/*'`.
- Only commits that are in `nq/automation` are used, so a ref cannot bring in patches nobody reviewed.
- The sync removes sets that no later release can need.
- It helps only if the set for main fitted at that commit. Since we refit on releases only, that is luck.

A hunk with one line of context can land in the wrong function when upstream adds lines above it,
and `git am` reports no error: on v1.4.317 a line of 0008 moved from `openPluginsPage` into
`openMobilePage`. That is about applying a patch
file; `nq-refit.sh` rebases commits instead. If you apply by hand, compare each touched file of the new tree with a `git merge-file`
of the old patched file, the old tag's file and the new tag's file.

Keep the series rebaseable: one commit per concern, as few desktop files as possible. Upstream
authorship stays on the ported commit.

A PR that adds, changes or drops a patch also updates the table in
[Changes on top of upstream](#changes-on-top-of-upstream).

## Naming upstream issues

GitHub closes an issue when a commit or PR text puts one of its closing words in front of it, and that
works across repositories: a text here closed upstream issue
[75419](https://github.com/stablyai/orca/issues/75419) by accident. So in every PR title, PR text and
commit message of this fork, patches included:

- never write "fix", "close" or "resolve", in any form, in front of an upstream issue. That goes for
  `stablyai/orca#1`, `#1` and the full link. A PR's text becomes the commit message when it is squashed.
- write "upstream issue" and the link instead.

Issues of this fork may still be closed that way (`Closes #88`). PRs to stablyai/orca are different: they
need "Fixes #" with an open upstream issue in their description.

## Pick up a release

### Spark hosts set up by `nq orca` (paired headless server)

The Spark boxes do **not** run the SSH-managed orcad that the Mac installs. `nq orca install` sets
up the headless `orca-server` tarball from `github.com/stablyai/orca` as a systemd user unit:
`~/.local/share/orca-server/releases/<v>`, a `current` symlink, `orca-server.service`, and
`orca-update.timer` running `nq orca update` hourly. The Mac pairs with it. `orca status` reports
`installMode: unsupported-headless-serve`, so neither orcad nor the desktop updates it. Only
`nq orca update` does, and it installs official releases only.

### Servers follow new releases by themselves

[`orca-nq-server.sh`](scripts/orca-nq-server.sh) puts such a server on this fork's releases and keeps
it there. Run it as the account that owns the server; it needs no sudo. Pick a commit of
`nq/automation`, read the script there, and install exactly that file:

```sh
curl -fsSLo /tmp/orca-nq-server.sh https://raw.githubusercontent.com/michalchmura/orca/<commit>/scripts/orca-nq-server.sh
echo "<sha256>  /tmp/orca-nq-server.sh" | sha256sum -c && bash /tmp/orca-nq-server.sh install

~/.orca-nq/orca-nq-server status                # installed, previous, newest, last result, next run
~/.orca-nq/orca-nq-server update                # look now; still waits for agents
~/.orca-nq/orca-nq-server auto off              # stop background updates (auto on starts them again)
~/.orca-nq/orca-nq-server check v1.4.315-nq.2   # download and verify one release, change nothing
~/.orca-nq/orca-nq-server switch v1.4.315-nq.2  # one chosen release, now, without waiting for agents
~/.orca-nq/orca-nq-server official              # back to the newest official server and its own timer
```

`install` adds a user service and timer, `orca-nq-update`, and turns `orca-update.timer` off, which
would put the official release back. It does not touch the server itself. Every 5 minutes, with a
random delay of up to a minute, the service:

1. Updates the server's plugins that ask for nothing new (`orca-ide plugin update --all`). The others
   stay as they are and are listed in `status` with their approve command
   ([details](#updates-reach-every-computer)).
2. Takes GitHub's latest release of this fork. It stops if that is not newer than the installed one.
3. Downloads it and compares its checksum and the version it reports. It refuses when the disk has
   less free space than the Orca data folder plus 1 GB.
4. Waits until every agent that `orca-ide agent list` shows is `done`, then goes ahead. An agent with
   an open question or approval counts as busy, and so does an answer it cannot read. While it waits,
   it updates plugins and looks for a newer release every 5 minutes. After 24 hours it updates
   anyway: terminals and agents survive a server restart.
5. Stops the server, copies the data folder to `data-backup-<time>`, switches and starts the server.
   The release counts as good when the server answers three times with the right version.
6. If not, it goes back to the old release and puts back the same state files as Orca's own rollback,
   because a new release can convert them. It skips the failed release and takes the next one. A
   failed backup skips the release too.

Only one run can work at a time, and it shares a lock with `nq orca`. The next run finishes a switch
that was cut off. `switch` turns background updates off when a newer release exists, since they would
undo it.

It keeps its two newest backups and, of the releases it installed, the current one, the previous one
and any that a terminal daemon still runs from. It deletes nothing that it did not create.

**When something fails**, `status` shows it under **Last result** and **Skipped release**, the service
is `failed` in `systemctl --user status orca-nq-update`, and the log is in
`journalctl --user -u orca-nq-update`.

**Updating the script.** It never replaces itself. To update it, run the two install lines again with
a newer commit. `status` prints the sha256 of the installed copy.

**What you trust.** The checksum comes from the same release as the download, so it catches a broken
download, not a bad release. Whoever can publish a release in this fork can run code on every server
that follows it, as the account that owns the server. `auto off` ends that.

To remove it, run `official`, or `auto off` to stay on the current release. Then delete `~/.orca-nq`
and `~/.config/systemd/user/orca-nq-update.*`.

**Can the desktop overwrite this server?** Not on these hosts today:

- The desktop never auto-updates a paired server. Its **Update behavior** setting covers the app
  itself; server rows update only from **Update** / **Update all**, and only rows in phase
  `available` or `failed` (`startRemoteServerUpdates`).
- A row becomes `available` only when the server advertises a working self-updater
  (`remoteUpdateSupport.automatic`). orcad enables it only on **linux-x64** node tarballs run with
  `serve --supervise` (`orcadRemoteUpdaterLaunchArch`: "arm64 stays gated off"). The Spark boxes
  are arm64, so `orca-ide status --json` reports `automatic: false, manualOnly: true` and the row
  can only say up to date, older than this app, or "update manually".
- `nq orca update` (the `orca-update.timer`) is the one thing here that installs stock builds.
  The updater above turns it off; keep it off while a fork release is live. `nq orca install` turns
  it on again, and `status` then says so.

On an **x64** host the self-updater runs, but from v1.4.324-nq.2 on a fork build refuses it (patch
0030): `remoteUpdateSupport` reports `disabled-by-host-policy`, the row has no **Update**, and a check,
download or install answers that this is an nq build and changes nothing. The same holds once upstream
lifts the arm64 gate. Before that release, do not press **Update all** for such a row.
From v1.4.329 on, official Orca servers also look for updates by themselves and restart onto them when
nothing runs. A fork build does not: patch 0030 never starts that search.

The desktop app on the Mac can stay the official build. Plugin RPC, hooks, events and MCP sync run
on the server. Manage the server's plugins from the Mac with `orca plugin … --environment <server>`,
or on the box with `orca-ide plugin …`. A server plugin's panel opens in a browser tab on the Mac
through the [panel gateway](#server-plugin-panels-on-the-desktop). With the fork's Mac app it shows
[in the sidebar](#server-plugin-panels-in-the-window).

A cleaner long-term setup: give `nq orca install|update` a release-repo option, such as
`--repo michalchmura/orca`. The fork's asset names and checksum file already match upstream's.
Its `--version` hold would then also cover fork tags.

### Hosts the Mac manages over SSH (Settings → SSH Hosts)

Here the desktop app owns orcad, and no setting or environment variable points it at this fork:

- The Mac installs its orcad under the SSH login's `~/.orca-remote` with data in `~/.orca`, never
  in `~/.local/share/orca-server`, so this path cannot overwrite a paired fork server. On every
  connect it activates its own bundled build when that differs from the active one
  (`planManagedOrcadAutoUpdate`), whatever the Update behavior setting says, unless the host last ran
  a newer version.
- "Newer" counts the fork build from patch 0030 on. So after you go back a build on the Mac
  (`orca-nq install <older tag>`), or connect from a second Mac on an older build, the host keeps its
  newer server: an app on `1.4.316+nq.24` no longer replaces `1.4.316+nq.25`. If that server was
  stopped, the older app does not start it. Update the app, or put its older server on the host on
  purpose with `orca environment update --environment <server> --force`. The official app and fork
  builds before 0030 do not have this check within one release: they still replace it.
- On connect, the Mac uploads the orcad bundled inside its own app. The readiness probe accepts
  only a server whose launcher build hash matches the bundle that client holds
  (`probeManagedOrcadReadiness`). If you replace files on the host by hand, the Mac rejects the
  server and redeploys its own.
- **Update** in Settings downloads from `https://github.com/stablyai/orca/releases`. The repo is
  hard-coded (`MAIN_RELEASE_REPO`), and the asset must be on a GitHub release host. The only
  override (`ORCA_TEST_ORCAD_UPDATE_RELEASE_BASE_URL`) works only in an isolated E2E profile
  (`ORCA_E2E_USER_DATA_DIR`) and only against a loopback URL.

So an SSH-managed host gets the plugin host only from the fork's [Mac app](#mac-app), which bundles
the patched orcad. Pressing **Update** for such a host in Settings would still fetch the official
server.

Prefer a paired headless server (the `nq orca` setup above) for hosts that need plugins. That
needs no desktop fork.
