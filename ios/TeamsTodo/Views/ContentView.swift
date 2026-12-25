import SwiftUI

struct ContentView: View {
    @EnvironmentObject var store: TaskStore
    @State private var selectedTab: Int = 0
    @State private var pendingTeamsURL: URL? = nil

    var body: some View {
        ZStack(alignment: .bottom) {
            TabView(selection: $selectedTab) {
                TodoListView(onOpenTeamsTab: { url in
                    pendingTeamsURL = url
                    selectedTab = 1
                })
                .tabItem {
                    Label("ToDo", systemImage: "checklist")
                }
                .badge(store.overdueCount + store.soonCount)
                .tag(0)

                TeamsSyncView(requestedURL: $pendingTeamsURL)
                    .tabItem {
                        Label("Teams同期", systemImage: "arrow.triangle.2.circlepath")
                    }
                    .tag(1)

                SettingsView()
                    .tabItem {
                        Label("設定", systemImage: "gearshape")
                    }
                    .tag(2)
            }

            if let message = store.toastMessage {
                HStack(spacing: 8) {
                    Circle()
                        .fill(Color.accentColor)
                        .frame(width: 8, height: 8)
                    Text(message)
                        .font(.footnote.weight(.medium))
                        .foregroundColor(.white)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(
                    Capsule()
                        .fill(Color(red: 0.08, green: 0.11, blue: 0.16).opacity(0.95))
                        .shadow(color: .black.opacity(0.22), radius: 10, y: 4)
                )
                .padding(.bottom, 64)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
    }
}
