import AppKit

let apps = NSWorkspace.shared.runningApplications
for app in apps {
  let bid = app.bundleIdentifier ?? ""
  let exe = app.executableURL?.lastPathComponent ?? ""
  let path = app.executableURL?.path ?? ""
  let name = app.localizedName ?? ""
  if bid == "com.riotgames.LeagueofLegends.GameClient" ||
     exe == "LeagueofLegends" ||
     (name == "League of Legends" && path.contains("/Game/")) {
    app.activate(options: [.activateIgnoringOtherApps])
    exit(0)
  }
}
exit(0)
