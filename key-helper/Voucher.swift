import CryptoKit
import Foundation
import Security

/// Verifies a GitHub artifact attestation (a Sigstore bundle) offline and answers one question: did
/// the release workflow vouch for this exact build? Every byte of the bundle is untrusted.
enum Voucher {
  struct Refused: Error { let reason: String }

  static let maximumSize = 256 * 1024

  static func check(_ bundle: Data, vouchesFor cdhash: Data) throws {
    guard bundle.count <= maximumSize else { throw Refused(reason: "voucher too large") }
    guard
      let json = try? JSONSerialization.jsonObject(with: bundle) as? [String: Any],
      let material = json["verificationMaterial"] as? [String: Any],
      let certificate = material["certificate"] as? [String: Any],
      let leaf = base64(certificate["rawBytes"]),
      let envelope = json["dsseEnvelope"] as? [String: Any],
      let type = envelope["payloadType"] as? String,
      let payload = base64(envelope["payload"]),
      let signatures = envelope["signatures"] as? [[String: Any]], signatures.count == 1,
      let signature = base64(signatures[0]["sig"])
    else { throw Refused(reason: "voucher is not a Sigstore bundle") }

    // When the signature was made, as Rekor's log signed it. The certificate must be valid then.
    let signedAt = try loggedAt(material["tlogEntries"], leaf: leaf, payload: payload, signature: signature)
    let key = try signer(leaf, at: signedAt)
    guard signedAt >= Policy.vouchedSince else { throw Refused(reason: "voucher is older than this helper accepts") }
    guard
      type == "application/vnd.in-toto+json",
      let parsed = try? P256.Signing.ECDSASignature(derRepresentation: signature),
      key.isValidSignature(parsed, for: preAuthEncoding(type, payload))
    else { throw Refused(reason: "voucher signature does not match") }

    // The workflow names two subjects: the app's cdhash, and the zip it published.
    guard
      let statement = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
      statement["_type"] as? String == "https://in-toto.io/Statement/v1",
      statement["predicateType"] as? String == Policy.predicateType,
      let subjects = statement["subject"] as? [[String: Any]]
    else { throw Refused(reason: "voucher is about something else") }
    let named = subjects.filter { Policy.cdhashSubjects.contains($0["name"] as? String ?? "") }
    guard named.count == 1, let digest = (named[0]["digest"] as? [String: String])?["sha256"], digest.count == 64 else {
      throw Refused(reason: "voucher is about something else")
    }
    // macOS's cdhash is the first 20 bytes of the SHA-256 the workflow vouched for.
    guard cdhash.count == 20, digest.hasPrefix(hex(cdhash)) else {
      throw Refused(reason: "voucher is for another build")
    }
  }

  /// Checks Rekor's signed promise that this signature, by this certificate, is in its log, and returns
  /// its time. Without it a key that leaked from one release could sign for years.
  private static func loggedAt(_ entries: Any?, leaf: Data, payload: Data, signature: Data) throws -> Date {
    let missing = Refused(reason: "voucher is not in the transparency log")
    guard
      let entries = entries as? [[String: Any]],
      let rekor = Data(base64Encoded: Policy.rekorKey),
      let logKey = try? P256.Signing.PublicKey(derRepresentation: rekor)
    else { throw missing }
    let logId = Data(SHA256.hash(data: rekor))
    for entry in entries {
      guard
        let id = (entry["logId"] as? [String: Any]).flatMap({ base64($0["keyId"]) }), id == logId,
        let body = entry["canonicalizedBody"] as? String, isBase64(body),
        let time = digits(entry["integratedTime"]), let index = digits(entry["logIndex"]),
        let set = (entry["inclusionPromise"] as? [String: Any]).flatMap({ base64($0["signedEntryTimestamp"]) }),
        let setSignature = try? P256.Signing.ECDSASignature(derRepresentation: set)
      else { continue }
      // Rekor signs this exact JSON: sorted keys, no spaces.
      let signed = "{\"body\":\"\(body)\",\"integratedTime\":\(time),\"logID\":\"\(hex(id))\",\"logIndex\":\(index)}"
      guard logKey.isValidSignature(setSignature, for: Data(signed.utf8)) else {
        throw Refused(reason: "voucher's log entry is not signed by Rekor")
      }
      guard
        let entryJSON = Data(base64Encoded: body),
        let parsed = try? JSONSerialization.jsonObject(with: entryJSON) as? [String: Any],
        parsed["kind"] as? String == "dsse", parsed["apiVersion"] as? String == "0.0.1",
        let spec = parsed["spec"] as? [String: Any],
        (spec["payloadHash"] as? [String: Any])?["value"] as? String == hex(Data(SHA256.hash(data: payload))),
        let logged = spec["signatures"] as? [[String: Any]], logged.count == 1,
        base64(logged[0]["signature"]) == signature,
        let pem = base64(logged[0]["verifier"]).flatMap({ String(data: $0, encoding: .ascii) }),
        Data(base64Encoded: pem.components(separatedBy: "\n").filter { !$0.hasPrefix("-----") }.joined()) == leaf
      else { throw Refused(reason: "voucher's log entry is about another signature") }
      guard let seconds = TimeInterval(time) else { throw missing }
      return Date(timeIntervalSince1970: seconds)
    }
    throw missing
  }

  private static func digits(_ value: Any?) -> String? {
    let text = (value as? String) ?? (value as? NSNumber).map { $0.stringValue }
    guard let text, (1...19).contains(text.count), text.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
    return text
  }

  private static func isBase64(_ text: String) -> Bool {
    !text.isEmpty && text.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "+/=".contains($0)) }
  }

  static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

  private static func base64(_ value: Any?) -> Data? { (value as? String).flatMap { Data(base64Encoded: $0) } }

  /// DSSE's pre-authentication encoding.
  private static func preAuthEncoding(_ type: String, _ payload: Data) -> Data {
    Data("DSSEv1 \(type.utf8.count) \(type) \(payload.count) ".utf8) + payload
  }

  /// The certificate's key, once its chain and every identity field are as Policy says.
  private static func signer(_ der: Data, at signedAt: Date) throws -> P256.Signing.PublicKey {
    guard
      let leaf = SecCertificateCreateWithData(nil, der as CFData),
      let root = Data(base64Encoded: Policy.root).flatMap({ SecCertificateCreateWithData(nil, $0 as CFData) }),
      let intermediate = Data(base64Encoded: Policy.intermediate)
        .flatMap({ SecCertificateCreateWithData(nil, $0 as CFData) })
    else { throw Refused(reason: "voucher certificate is unreadable") }
    // The same bytes that SecTrust checks are the ones read here.
    let fields = try LeafFields(SecCertificateCopyData(leaf) as Data)
    guard signedAt >= fields.notBefore, signedAt <= fields.notAfter else {
      throw Refused(reason: "voucher was signed outside its certificate's lifetime")
    }

    var trust: SecTrust?
    guard
      SecTrustCreateWithCertificates([leaf, intermediate] as CFArray, SecPolicyCreateBasicX509(), &trust) == errSecSuccess,
      let trust,
      SecTrustSetAnchorCertificates(trust, [root] as CFArray) == errSecSuccess,
      SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
      SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess,
      // These certificates live ten minutes; the log says the signature was made inside them.
      SecTrustSetVerifyDate(trust, signedAt as CFDate) == errSecSuccess
    else { throw Refused(reason: "voucher certificate could not be checked") }
    guard SecTrustEvaluateWithError(trust, nil) else {
      throw Refused(reason: "voucher certificate is not from Sigstore")
    }

    let expected: [(String, [UInt8], String)] = [
      ("issuer", LeafFields.sigstore(8), Policy.issuer),
      ("workflow", LeafFields.sigstore(9), Policy.workflow),
      ("runner", LeafFields.sigstore(11), Policy.runner),
      ("repository", LeafFields.sigstore(15), Policy.repositoryId),
      ("build workflow", LeafFields.sigstore(18), Policy.workflow)
    ]
    for (name, oid, value) in expected {
      guard fields.extensions[oid] == Data([0x0c, UInt8(value.utf8.count)]) + Data(value.utf8) else {
        throw Refused(reason: "voucher has another \(name)")
      }
    }
    guard
      let exported = SecCertificateCopyKey(leaf).flatMap({ SecKeyCopyExternalRepresentation($0, nil) }) as Data?,
      let key = try? P256.Signing.PublicKey(x963Representation: exported)
    else { throw Refused(reason: "voucher key is not P-256") }
    return key
  }
}

/// Just enough DER for a certificate's dates and extension values.
struct LeafFields {
  let notBefore: Date
  let notAfter: Date
  let extensions: [[UInt8]: Data]

  /// 1.3.6.1.4.1.57264.1.<n>, Fulcio's extensions, for n below 128.
  static func sigstore(_ n: UInt8) -> [UInt8] { [0x2b, 0x06, 0x01, 0x04, 0x01, 0x83, 0xbf, 0x30, 0x01, n] }

  init(_ der: Data) throws {
    var certificate = DER(der)
    var outer = DER(try certificate.next(0x30))
    var body = DER(try outer.next(0x30))
    _ = try body.next(0xa0)  // version
    _ = try body.next(0x02)  // serial
    _ = try body.next(0x30)  // signature algorithm
    _ = try body.next(0x30)  // issuer
    var validity = DER(try body.next(0x30))
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(identifier: "UTC")
    format.dateFormat = "yyMMddHHmmss'Z'"
    guard
      let from = String(data: try validity.next(0x17), encoding: .ascii), let start = format.date(from: from),
      let until = String(data: try validity.next(0x17), encoding: .ascii), let end = format.date(from: until)
    else { throw Voucher.Refused(reason: "voucher certificate has no readable date") }
    notBefore = start
    notAfter = end
    var found: [[UInt8]: Data] = [:]
    while !body.isEmpty {
      let (tag, value) = try body.next()
      guard tag == 0xa3 else { continue }
      var wrapper = DER(value)
      var list = DER(try wrapper.next(0x30))
      while !list.isEmpty {
        var entry = DER(try list.next(0x30))
        let oid = [UInt8](try entry.next(0x06))
        var (tag, value) = try entry.next()
        if tag == 0x01 { (tag, value) = try entry.next() }  // critical
        guard tag == 0x04, entry.isEmpty, found.updateValue(value, forKey: oid) == nil else {
          throw Voucher.Refused(reason: "voucher certificate has a malformed extension")
        }
      }
    }
    extensions = found
  }
}

struct DER {
  private var rest: [UInt8]
  init(_ data: Data) { rest = [UInt8](data) }
  var isEmpty: Bool { rest.isEmpty }

  mutating func next(_ expected: UInt8) throws -> Data {
    let (tag, value) = try next()
    guard tag == expected else { throw Voucher.Refused(reason: "voucher certificate has an unexpected field") }
    return value
  }

  mutating func next() throws -> (UInt8, Data) {
    let malformed = Voucher.Refused(reason: "voucher certificate is malformed")
    guard rest.count >= 2 else { throw malformed }
    let tag = rest[0]
    var length = Int(rest[1])
    var start = 2
    if length >= 0x80 {
      let bytes = length & 0x7f
      guard (1...3).contains(bytes), rest.count >= 2 + bytes else { throw malformed }
      length = rest[2..<(2 + bytes)].reduce(0) { $0 << 8 | Int($1) }
      start += bytes
    }
    guard rest.count - start >= length else { throw malformed }
    let value = Data(rest[start..<(start + length)])
    rest.removeFirst(start + length)
    return (tag, value)
  }
}
