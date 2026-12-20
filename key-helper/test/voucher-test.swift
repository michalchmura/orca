import Foundation
// voucher-test <bundle> <cdhash hex>: prints "accepted" or "refused: <reason>".
let arguments = CommandLine.arguments
var cdhash = Data()
var rest = Substring(arguments[2])
while !rest.isEmpty { cdhash.append(UInt8(rest.prefix(2), radix: 16)!); rest = rest.dropFirst(2) }
do {
  try Voucher.check(try Data(contentsOf: URL(fileURLWithPath: arguments[1])), vouchesFor: cdhash)
  print("accepted")
} catch { print("refused: \((error as? Voucher.Refused)?.reason ?? "\(error)")") }
