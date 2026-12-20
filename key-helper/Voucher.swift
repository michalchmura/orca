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

    let key = try signer(leaf)
    guard
      type == "application/vnd.in-toto+json",
      let parsed = try? P256.Signing.ECDSASignature(derRepresentation: signature),
      key.isValidSignature(parsed, for: preAuthEncoding(type, payload))
    else { throw Refused(reason: "voucher signature does not match") }

    guard
      let statement = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
      statement["_type"] as? String == "https://in-toto.io/Statement/v1",
      statement["predicateType"] as? String == Policy.predicateType,
      let subjects = statement["subject"] as? [[String: Any]], subjects.count == 1,
      let digest = (subjects[0]["digest"] as? [String: String])?["sha256"], digest.count == 64
    else { throw Refused(reason: "voucher is about something else") }
    // macOS's cdhash is the first 20 bytes of the SHA-256 the workflow vouched for.
    guard cdhash.count == 20, digest.hasPrefix(hex(cdhash)) else {
      throw Refused(reason: "voucher is for another build")
    }
  }

  static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

  private static func base64(_ value: Any?) -> Data? { (value as? String).flatMap { Data(base64Encoded: $0) } }

  /// DSSE's pre-authentication encoding.
  private static func preAuthEncoding(_ type: String, _ payload: Data) -> Data {
    Data("DSSEv1 \(type.utf8.count) \(type) \(payload.count) ".utf8) + payload
  }

  /// The certificate's key, once its chain and every identity field are as Policy says.
  private static func signer(_ der: Data) throws -> P256.Signing.PublicKey {
    guard
      let leaf = SecCertificateCreateWithData(nil, der as CFData),
      let root = Data(base64Encoded: Policy.root).flatMap({ SecCertificateCreateWithData(nil, $0 as CFData) }),
      let intermediate = Data(base64Encoded: Policy.intermediate)
        .flatMap({ SecCertificateCreateWithData(nil, $0 as CFData) })
    else { throw Refused(reason: "voucher certificate is unreadable") }
    // The same bytes that SecTrust checks are the ones read here.
    let fields = try LeafFields(SecCertificateCopyData(leaf) as Data)

    var trust: SecTrust?
    guard
      SecTrustCreateWithCertificates([leaf, intermediate] as CFArray, SecPolicyCreateBasicX509(), &trust) == errSecSuccess,
      let trust,
      SecTrustSetAnchorCertificates(trust, [root] as CFArray) == errSecSuccess,
      SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
      SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess,
      // These certificates live ten minutes; what counts is that the CA issued one to our workflow.
      SecTrustSetVerifyDate(trust, fields.notBefore as CFDate) == errSecSuccess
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

/// Just enough DER for a certificate's start date and extension values.
struct LeafFields {
  let notBefore: Date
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
      let text = String(data: try validity.next(0x17), encoding: .ascii),
      let start = format.date(from: text)
    else { throw Voucher.Refused(reason: "voucher certificate has no readable date") }
    notBefore = start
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
