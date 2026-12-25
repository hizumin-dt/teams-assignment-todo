import SwiftUI

@main
struct TeamsTodoApp: App {
    @StateObject private var store = TaskStore()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(store)
                .preferredColorScheme(store.settings.theme.colorScheme)
        }
    }
}
