# Key helper: one keychain approval instead of one per update

## Problem

macOS ties the "Always Allow" on the keychain item "orca Safe Storage" to one exact program. Our Orca
is ad-hoc signed, so every update is a new program and macOS asks again.

## Idea

A small program, `orca-nq-key-helper`, is built once and shipped unchanged in every release. It reads
the item and hands the key only to our Orca. macOS approves the helper once.

## Where Electron reads the key

Electron 45.6.1 (Chromium 156.0.8078.129), as shipped in v1.4.316-nq.11:

| Place | Reads the key? |
| --- | --- |
| `safeStorage`, synchronous and async | Yes, at the first call, not at import or at `ready` (`electron_api_safe_storage.cc`) |
| Cookie encryption | Only with the `cookie_encryption` fuse. It is `0` in the shipped binary. |
| Anything else in Electron's `shell/` | No other use of `OSCrypt` or `os_crypt_async` |

Orca calls `safeStorage` from one module, `src/main/host/safe-storage-availability.ts`, plus one probe
in `electron-secret-store.ts`. The backend process asks the main process. So the patch swaps the
backend inside that one module. No patched Electron.

**The item.** Service `orca Safe Storage`, account `orca Key`, as measured on a Mac for nq.11 and the
official app (one item, shared). The helper asks for exactly that item.

**Existing data.** Both directions use Chromium's format: prefix `v10`, AES-128-CBC, key from
PBKDF2-SHA1 over the item's password. Orca gets the same password, so it opens old data, and the
official app opens new data. Nothing is converted. The helper cannot write: if there is no item, Orca
makes it through Electron as before.

## How it works

1. `orca-nq.sh` copies the helper from the app to `~/.orca-nq/key-helper`, registers it with launchd
   for this user, and stores the release's voucher as `vouchers/<cdhash>.json`.
2. At start, before the profile loads, Orca sends the helper an XPC message. It carries no data except
   "may you show a prompt".
3. The helper identifies the sender (next section) and only then touches the keychain.
4. The password comes back in the XPC reply: kernel memory, no file, pipe, argument, environment
   variable or socket. Orca derives the key and keeps it in memory, as Electron does today.

The helper returns the password and not a derived key, so a change in Chromium's derivation does not
need a new helper.

## Who gets the key

All of these must hold:

1. **The sender is identified by the kernel.** `SecCodeCreateWithXPCMessage` uses the audit token of
   the message. It includes a version that changes at `exec`, so a process that sends and then turns
   into Orca, or whose id is reused, does not pass. That is the race in the prototype.
2. **GitHub vouches for that exact build.** The voucher is a GitHub artifact attestation of the app's
   cdhash. The helper checks it offline: chain to Sigstore's CA, signature, and that the certificate
   was issued to `nq-mac-app.yml` on `nq/automation` of repository id 1503107720, on a GitHub-hosted
   runner, for our own predicate type.
3. **The running process has that cdhash** and the identifier `com.stablyai.orca`, checked by macOS.

The other way round, Orca believes only a helper with one of two pinned cdhashes (arm64, x64).
Otherwise a fake helper could make Orca seal new secrets with a key it chose.

## No signing key

The report expected a self-signed key in GitHub. This design has none. For each release GitHub issues
a certificate that lives ten minutes, to a key that exists only inside one job step.

- A pull request, another branch, another workflow file or a fork gets a certificate with another
  name, which the helper refuses. A workflow of another repository that calls ours is refused by the
  repository id.
- What counts is who can change `nq/automation`. The same people can already publish a release that the
  Mac installs and runs by itself. The helper trusts nobody new.
- There is nothing to leak, renew or store. The job that gets the certificate runs no npm code.

**If that trust is broken anyway.** Somebody who gets code onto `nq/automation` can have a malicious
app vouched for. Today the same person ships the same app and the owner, who is asked after every
update, presses Always Allow. Recovery: remove the code, ship a new helper that also names a later
workflow file, run `orca-nq install`. Rotating the stored secrets is needed in both cases.

## Compared with today

Threat: a program that already runs as the owner, without admin rights.

| It tries to | Today | With the helper |
| --- | --- | --- |
| Read the item itself | macOS asks | The same |
| Ask the helper | | Refused, without a prompt |
| Start Orca with `--inspect`, `ELECTRON_RUN_AS_NODE=1`, `NODE_OPTIONS` or an injected library, and read the key | Works once Orca is approved | Works, the same |
| Change `app.asar` in a copy of Orca and start it | Works: neither the kernel nor the keychain looks at it | Works, the same |
| Replace the helper's file or launchd job | | Orca does not believe it, macOS does not know it. Orca falls back to the normal prompt. |
| Start the helper with an injected library | nq builds have no hardened runtime, so injecting into Orca works | macOS blocks it, unless System Integrity Protection is off |
| Delete the voucher or the helper | | Normal prompt |

**Does `--inspect` make the caller check pointless?** Against a program written to attack Orca, yes,
and the same is true of macOS's own check today. Against every other program the check works as the
macOS prompt does. So the helper is as strong as today there, not stronger.

**What would close it:** turn off Electron's fuses `run_as_node`, `node_options` and
`node_cli_inspect`, turn on `embedded_asar_integrity_validation` and `only_load_app_from_asar`, sign
with the hardened runtime, and let the helper demand the hardened runtime of its caller. Orca starts
its plugin workers, file watchers and command line tool with `run_as_node`, so this is a larger
change and belongs upstream. The official app has the same gap.

**System Integrity Protection.** The helper has the hardened runtime and library validation. macOS
enforces them against injected libraries only while SIP is on, its default. With SIP off a program of
the owner can inject into the helper and read the key, as it can with Orca today. GitHub's Mac runners
have SIP off, so our tests show the second case and cannot show the first.

**Weaker than today:**

- A new build gets the key without a click. Today the prompt after an update is a (weak) moment to
  notice an update nobody expected.
- Every build GitHub ever vouched for is accepted, also an old one with a known flaw. Today that holds
  for the builds the owner once approved.
- There is one more program that can read the key: about 400 lines that parse a file any program of
  the owner can write. It is Swift without unsafe parsing, and checks the sender's identity before it
  reads the keychain.

**Stronger than today:** the owner stops typing the login password into a dialog after every update,
which is the habit a fake dialog would use.

## When something is missing

Orca uses Electron's `safeStorage`, with the normal prompt, when the helper is missing, refuses, has
another identity, crashes, says no, or does not answer a silent request in 5 seconds. The log line
starts with `[secrets] key helper not used`. Only the helper's own approval prompt is waited for
without limit, like Orca's today.

## The binary

- `dist/orca-nq-key-helper` is in git: universal, ad-hoc signed, hardened. Its two cdhashes are pinned
  in the Orca patch, and the Mac build fails when they differ. A pull request that changes the bytes
  shows up as a changed binary and a changed pin.
- `build.sh` gives the same bytes from the same Xcode, so anybody can check the file against the
  source.
- electron-builder must not sign it again (`signIgnore`).

**When it must change** (a flaw, Sigstore's CA changes, the workflow is renamed): build it, commit the
file and the new pins together. The next release installs it, and macOS asks once. Until then Orca
falls back to the prompt. Sigstore's CA certificates in it are valid until 2031-10-05, but Sigstore
could change its CA earlier.

## Removal and going back

`orca-nq official` removes the helper, its launchd job and the vouchers. The item and the data sealed
with it stay. The item keeps an entry that approves the helper's exact bytes; the helper is public, but
it only answers vouched builds of Orca.
