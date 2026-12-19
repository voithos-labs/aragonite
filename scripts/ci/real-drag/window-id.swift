// Prints the window server's id of an app's frontmost ordinary window, for `screencapture -l`;
// it asks the window server, not the app, so no Automation prompt appears. `drag.sh` runs it.
//
//   window-id <app name>
import CoreGraphics
import Foundation

let owner = CommandLine.arguments.dropFirst().first ?? ""
let windows =
	CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
	as? [[String: Any]] ?? []
let front = windows.first {
	$0[kCGWindowOwnerName as String] as? String == owner && $0[kCGWindowLayer as String] as? Int == 0
}
guard let id = front?[kCGWindowNumber as String] as? Int else { exit(1) }
print(id)
