# Key helper: one keychain approval instead of one per update

## Problem

macOS ties the "Always Allow" on the keychain item "orca Safe Storage" to one exact program. Our Orca
is ad-hoc signed, so every update is a new program and macOS asks again.

## Idea

A small program, `orca-nq-key-helper`, is built once and shipped unchanged in every release. It reads
the item and hands the key only to processes whose main program is a build of our Orca that GitHub
vouched for. macOS approves the helper once. That identifies a program file, not what the process
does: see [Compared with today](#compared-with-today).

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
makes it through Electron as before. The helper looks the item up as Electron does, through the
search list, and gives it out only when it comes from the login keychain
(`~/Library/Keychains/login.keychain-db`). Any program of the owner can change the search list to
put a keychain with an item of its own first; the helper then refuses, and Orca falls back to
Electron, which takes that item as it does today. The helper does not open the login keychain
itself, so it shares Electron's view of the keychain in securityd.

**A loss seen in testing, not caused by the helper.** On GitHub's Mac runners, with the runner's login
keychain replaced by a test one, the item sometimes disappeared between two starts, and the next start
made a new one, so what was sealed with the old one could not be opened. A control run with only
builds that have no key helper (nq.11 and the official app) lost it too: 9 of 20 starts found the
setting unreadable after the item disappeared at start 11 (run 50742715824). It has not been seen
on a real Mac. Worth knowing for anyone who replaces a login keychain to test Orca.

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
2. **GitHub vouches for that exact build.** The voucher is a GitHub artifact attestation with two
   subjects: the app's cdhash (`orca-nq-macos-<arch>.cdhash`) and the published zip's sha256. The
   helper checks it offline:
   - Rekor's signed entry timestamp, with Rekor's key in the helper. The entry must be for this
     signature, this certificate and this payload. Its time must fall inside the certificate's ten
     minutes, and must not be before `Policy.vouchedSince`.
   - The chain to Sigstore's CA, at that time.
   - The certificate was issued to `nq-mac-app.yml` on `nq/automation` of repository id 1503107720,
     on a GitHub-hosted runner.
   - The DSSE signature and our own predicate type.
3. **The running process has that cdhash** and the identifier `com.stablyai.orca`, checked by macOS.

This proves which program file the process started from, not that it runs only Orca's own code.

The other way round, Orca believes only a helper with one of two pinned cdhashes (arm64, x64).
Otherwise a fake helper could make Orca seal new secrets with a key it chose.

## No signing key

The report expected a self-signed key in GitHub. This design has none. For each release GitHub issues
a certificate that lives ten minutes, to a key that exists only inside one job step.

- A pull request, another branch, another workflow file or a fork gets a certificate with another
  name, which the helper refuses. A workflow of another repository that calls ours is refused by the
  repository id.
- The certificate names the workflow file, not the code it builds, so the workflow binds the code:
  - `nq-mac-app.yml` builds a release's app only when it runs on `nq/automation`.
  - Its `plan` refuses a release whose record names patches that `nq/automation` does not contain.
    Before this, any branch could publish a release record, and its code would have been vouched.
  - `nq-sync-release.yml` publishes only from `nq/automation`; other branches are dry runs.
- `vouch` reads the cdhash from the zip it is about to publish, with `scripts/nq-cdhash.mjs`, and
  attests the zip's sha256 as well. It fails when the build job reported another cdhash. So a voucher
  can only name the published app. The build job runs upstream's whole npm tree: a bad dependency
  can still put bad code into the app itself, as today, but cannot get a hidden second program
  vouched.
- Every action in `vouch` is pinned by commit, because any step there could ask for the signing token.
- What counts is who can change `nq/automation`. The same people can already publish a release that the
  Mac installs and runs by itself. The helper trusts nobody new.
- There is nothing to leak, renew or store.

**If that trust is broken anyway.** Somebody who gets code onto `nq/automation` can have a malicious
app vouched for. Today the same person ships the same app and the owner, who is asked after every
update, presses Always Allow.

**Recovery means a new keychain item, not only new secrets.** The item's approval of a helper stays
after that helper is replaced or removed. The helper is public, so a program of the owner can start
a copy of the old one under its own launchd job, and every old voucher stays valid for it. So:

1. Remove the bad code, raise `Policy.vouchedSince` past the bad releases, and ship that helper.
2. Rotate the item: quit Orca, delete "orca Safe Storage" in Keychain Access, and start Orca. Orca
   makes a new item. The secrets sealed with the old one cannot be opened any more and must be entered
   again, as when the item is lost today.
3. Rotate the secrets themselves where they came from (tokens, keys).

Without step 2 the old helper and the bad builds keep working.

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
| Load `Contents/Resources/orca_key_helper_client.node` from JavaScript running under Orca's program (the `orca` CLI, a plugin worker, `ELECTRON_RUN_AS_NODE`) | Needs native code, which nq builds load without checks | One `require` returns the raw password |
| Start a copy of an old helper after it was replaced or removed | | Reads the item without a prompt, unless the item was rotated (see Recovery) |

**Does `--inspect` make the caller check pointless?** Against a program written to attack Orca, yes,
and the same is true of macOS's own check today. Against every other program the check works as the
macOS prompt does. So the helper is as strong as today there, not stronger.

**The client add-on** (`orca_key_helper_client.node`) makes the raw password one `require` away for any
JavaScript that runs as Orca's own program. Native code could do the same already, because nq builds
have no library validation, but it needed a compiler or a library file. If the fuses below are ever
set, the helper should also refuse callers that run in Node mode. Today it cannot tell.

**What would close it:** turn off Electron's fuses `run_as_node`, `node_options` and
`node_cli_inspect`, turn on `embedded_asar_integrity_validation` and `only_load_app_from_asar`, sign
with the hardened runtime, and let the helper demand the hardened runtime of its caller. Orca starts
its plugin workers, file watchers and command line tool with `run_as_node`, so this is a larger
change and belongs upstream. The official app has the same gap.

**System Integrity Protection.** The helper has the hardened runtime and library validation. macOS
enforces them against injected libraries only while SIP is on, its default. With SIP off a program of
the owner can inject into the helper and read the key, as it can with Orca today. GitHub's Mac runners
have SIP off, so our tests show the second case and cannot show the first. **Someone must check this
once on a Mac with SIP on**, before relying on it:
`DYLD_INSERT_LIBRARIES=<any dylib> ~/.orca-nq/key-helper/orca-nq-key-helper` must not load it.

**Weaker than today:**

- A new build gets the key without a click. Today the prompt after an update is a (weak) moment to
  notice an update nobody expected.
- Every build GitHub vouched for since `Policy.vouchedSince` is accepted, also an old one with a known
  flaw. There is no revocation list: dropping builds needs a new helper with a later date (one more
  prompt). Today the same holds for the builds the owner once approved.
- Rekor's log is checked by its signed promise, not by an inclusion proof against a checkpoint
  somebody monitors. A Rekor key compromise together with a leaked signing key would pass. GitHub
  could also move attestations to Rekor's newer logs, which sign no such promise. The helper then
  refuses every voucher and Orca falls back to the prompt, until a helper that checks those logs is
  shipped.
- There is one more program that can read the key: about 410 lines that parse a file any program of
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
  in the Orca patch. A pull request that changes the bytes shows up as a changed binary and a changed
  pin.
- Checked by machines, not by trust in whoever committed it:
  - `pr-check` (required) parses the binary on Linux and fails when its cdhashes are not the pins.
  - Every Mac build, also for a release, rebuilds the helper from source with Xcode 16.4 and fails
    when the bytes differ. That happens before anything from npm runs.
  - The PR job `key-helper` does the same and runs the helper's tests.
- `build.sh` gives the same bytes from the same Xcode on any Mac. When GitHub's images drop Xcode
  16.4, the builds fail until the path is changed to an Xcode that gives the same bytes, or a new
  helper is made.
- electron-builder must not sign it again (`signIgnore`).

**When it must change** (a flaw, Sigstore's CA changes, the workflow is renamed): build it, commit the
file and the new pins together. The next release installs it, and macOS asks once. Until then Orca
falls back to the prompt. Sigstore's CA certificates in it are valid until 2031-10-05, but Sigstore
could change its CA earlier.

## Removal and going back

`orca-nq official` removes the helper, its launchd job and the vouchers. The item and the data sealed
with it stay. In Terminal it then offers to take the helper's approval out of the item's partition
list (`security set-generic-password-partition-list`, which asks for the login password). Every other
entry, such as the official app's `teamid:`, is kept. Without that, the item keeps approving the
helper's exact bytes, and a copy of the helper would still read it (see Recovery).
