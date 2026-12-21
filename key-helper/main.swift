// Reads the "orca Safe Storage" key and hands it to processes whose main program is an nq build of Orca
// that GitHub vouched for. That identifies a program file, not what the process runs: Orca run as plain
// Node or with --inspect passes too (DESIGN.md). macOS ties its Always Allow to this exact helper, so it
// is built once and not rebuilt with Orca.
import Foundation
import Security
import XPC
import os

let log = Logger(subsystem: "com.michalchmura.orca-nq", category: "key-helper")
// Not $HOME: whoever starts a program chooses its environment.
let home = getpwuid(getuid()).map { String(cString: $0.pointee.pw_dir) }
let keychain = DispatchQueue(label: "keychain")
let prompting = OSAllocatedUnfairLock(initialState: false)

/// What Orca gets back. Anything but `key` makes it use its own keychain access, as without a helper.
enum Answer {
  case key(Data)
  case needsApproval
  case refused(String)
  case unavailable(OSStatus)
}

/// The build that sent this very message. XPC takes the sender's audit token from the kernel, so a
/// process that sends and then turns into Orca, or whose id is reused, is not mistaken for Orca.
func identifyCaller(_ message: xpc_object_t) throws {
  var code: SecCode?
  guard SecCodeCreateWithXPCMessage(message, [], &code) == errSecSuccess, let code else {
    throw Voucher.Refused(reason: "caller is gone")
  }
  var onDisk: SecStaticCode?
  var information: CFDictionary?
  guard
    SecCodeCopyStaticCode(code, [], &onDisk) == errSecSuccess, let onDisk,
    SecCodeCopySigningInformation(onDisk, [], &information) == errSecSuccess,
    let cdhash = (information as? [CFString: Any])?[kSecCodeInfoUnique] as? Data, cdhash.count == 20
  else { throw Voucher.Refused(reason: "caller is gone or not signed") }

  let name = Voucher.hex(cdhash)
  guard let home else { throw Voucher.Refused(reason: "no home folder") }
  let path = home + "/.orca-nq/key-helper/vouchers/\(name).json"
  guard let bundle = readVoucher(path) else {
    throw Voucher.Refused(reason: "no voucher for build \(name)")
  }
  try Voucher.check(bundle, vouchesFor: cdhash)

  // Last, and against the running process: the hash above came from the file on disk.
  var requirement: SecRequirement?
  let text = "identifier \"\(Policy.callerIdentifier)\" and cdhash H\"\(name)\""
  guard
    SecRequirementCreateWithString(text as CFString, [], &requirement) == errSecSuccess,
    SecCodeCheckValidity(code, [], requirement) == errSecSuccess
  else { throw Voucher.Refused(reason: "caller is not the build it claims to be") }
}

func readVoucher(_ path: String) -> Data? {
  // Regular files only: a pipe would hang the helper.
  let file = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
  guard file >= 0 else { return nil }
  let handle = FileHandle(fileDescriptor: file, closeOnDealloc: true)
  var info = stat()
  guard fstat(file, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_size <= Voucher.maximumSize else { return nil }
  return try? handle.read(upToCount: Voucher.maximumSize)
}

/// The item lives in a file keychain, for which macOS has only these deprecated calls. Looked up as
/// Electron looks it up, through the search list, so both share one copy of the keychain in securityd.
/// The item must come from the login keychain: another program could put a keychain with an item of
/// its own first in that list.
func readKey(interactive: Bool) -> Answer {
  SecKeychainSetUserInteractionAllowed(interactive)
  var length: UInt32 = 0
  var bytes: UnsafeMutableRawPointer?
  var item: SecKeychainItem?
  let status = SecKeychainFindGenericPassword(
    nil, UInt32(Policy.keychainService.utf8.count), Policy.keychainService,
    UInt32(Policy.keychainAccount.utf8.count), Policy.keychainAccount, &length, &bytes, &item)
  switch status {
  case errSecSuccess:
    defer { SecKeychainItemFreeContent(nil, bytes) }
    guard let item, isInLoginKeychain(item) else { return .unavailable(errSecNoSuchKeychain) }
    guard let bytes, length > 0 else { return .unavailable(errSecDecode) }
    return .key(Data(bytes: bytes, count: Int(length)))
  // With prompts off, macOS answers "not approved yet" with either of these.
  case errSecInteractionNotAllowed where !interactive, errSecAuthFailed where !interactive:
    return .needsApproval
  default:
    return .unavailable(status)
  }
}

func isInLoginKeychain(_ item: SecKeychainItem) -> Bool {
  var keychain: SecKeychain?
  guard let home, SecKeychainItemCopyKeychain(item, &keychain) == errSecSuccess, let keychain else { return false }
  var path = [CChar](repeating: 0, count: Int(PATH_MAX) + 1)
  var size = UInt32(PATH_MAX)
  guard SecKeychainGetPath(keychain, &size, &path) == errSecSuccess else { return false }
  return String(cString: path) == home + "/Library/Keychains/login.keychain-db"
}

func serve(interactive: Bool, _ done: @escaping (Answer) -> Void) {
  // A prompt can stay open for hours; a caller that did not ask for one must not wait behind it.
  if !interactive, prompting.withLock({ $0 }) { return done(.needsApproval) }
  keychain.async {
    let silent = readKey(interactive: false)
    guard interactive, case .needsApproval = silent else { return done(silent) }
    prompting.withLock { $0 = true }
    let answer = readKey(interactive: true)
    prompting.withLock { $0 = false }
    done(answer)
  }
}

func reply(to message: xpc_object_t, _ answer: Answer) {
  guard let reply = xpc_dictionary_create_reply(message) else { return }
  switch answer {
  case .key(let key):
    xpc_dictionary_set_string(reply, "status", "ok")
    key.withUnsafeBytes { xpc_dictionary_set_data(reply, "key", $0.baseAddress!, $0.count) }
    log.notice("gave the key to an nq build of Orca")
  case .needsApproval:
    xpc_dictionary_set_string(reply, "status", "needs-approval")
  case .refused(let reason):
    xpc_dictionary_set_string(reply, "status", "refused")
    xpc_dictionary_set_string(reply, "reason", reason)
    log.error("refused: \(reason, privacy: .public)")
  case .unavailable(let status):
    xpc_dictionary_set_string(reply, "status", "unavailable")
    xpc_dictionary_set_string(reply, "reason", "keychain error \(status)")
    log.error("keychain error \(status)")
  }
  if let sender = xpc_dictionary_get_remote_connection(message) { xpc_connection_send_message(sender, reply) }
}

func handle(_ message: xpc_object_t) {
  guard xpc_get_type(message) == XPC_TYPE_DICTIONARY else { return }
  do {
    try identifyCaller(message)
  } catch {
    return reply(to: message, .refused((error as? Voucher.Refused)?.reason ?? "unknown"))
  }
  serve(interactive: xpc_dictionary_get_bool(message, "interactive")) { reply(to: message, $0) }
}

let listener = xpc_connection_create_mach_service(
  Policy.machService, nil, UInt64(XPC_CONNECTION_MACH_SERVICE_LISTENER))
xpc_connection_set_event_handler(listener) { peer in
  guard xpc_get_type(peer) == XPC_TYPE_CONNECTION else { exit(1) }
  // Same user only, also if launchd ever offered the service more widely.
  guard xpc_connection_get_euid(peer) == geteuid() else { return xpc_connection_cancel(peer) }
  xpc_connection_set_event_handler(peer) { handle($0) }
  xpc_connection_activate(peer)
}
xpc_connection_activate(listener)
dispatchMain()
