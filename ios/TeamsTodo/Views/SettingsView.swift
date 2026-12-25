import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var store: TaskStore
    @ObservedObject private var notif = NotificationManager.shared

    @State private var showClearCompletedConfirm = false
    @State private var showClearCookiesConfirm = false
    @State private var icsShareURL: URL? = nil

    private let timingOptions = [24, 6, 3, 1]

    var body: some View {
        NavigationStack {
            Form {
                Section("締切リマインダー通知") {
                    Toggle("ローカル通知を有効にする", isOn: Binding(
                        get: { store.settings.notificationsEnabled },
                        set: { newValue in
                            store.settings.notificationsEnabled = newValue
                            store.persist()
                            if newValue {
                                Task {
                                    let granted = await notif.requestAuthorization()
                                    if granted {
                                        notif.rescheduleNotifications(for: store.tasks, settings: store.settings)
                                        store.showToast("締切通知を予約しました")
                                    } else {
                                        store.showToast("iOS設定で通知を許可してください")
                                    }
                                }
                            }
                        }
                    ))

                    if store.settings.notificationsEnabled {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("通知タイミング")
                                .font(.subheadline)
                            HStack(spacing: 8) {
                                ForEach(timingOptions, id: \.self) { hours in
                                    let selected = store.settings.notifyBeforeHours.contains(hours)
                                    Button {
                                        toggleNotificationHour(hours)
                                    } label: {
                                        Text("\(hours)時間前")
                                            .font(.caption.weight(selected ? .semibold : .regular))
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 6)
                                            .foregroundColor(selected ? .white : .primary)
                                            .background(
                                                Capsule()
                                                    .fill(selected ? Color.accentColor : Color(.tertiarySystemFill))
                                            )
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }

                Section("表示・Teams ブラウザ") {
                    Picker("テーマ", selection: Binding(
                        get: { store.settings.theme },
                        set: { newVal in
                            store.settings.theme = newVal
                            store.persist()
                        }
                    )) {
                        ForEach(AppThemeOption.allCases) { opt in
                            Text(opt.label).tag(opt)
                        }
                    }

                    Toggle("Teams をデスクトップ版で表示", isOn: Binding(
                        get: { store.settings.preferDesktopTeams },
                        set: { newVal in
                            store.settings.preferDesktopTeams = newVal
                            store.persist()
                        }
                    ))
                    Text("iPhone で「Teams アプリをインストール」画面が出るのを防ぐためオンを推奨します。")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }

                Section("データ管理・カレンダー連携") {
                    if let url = icsShareURL {
                        ShareLink(item: url) {
                            Label("iOS カレンダー用に書き出す (.ics)", systemImage: "calendar.badge.plus")
                        }
                    } else {
                        Button {
                            icsShareURL = store.exportICSFileURL()
                        } label: {
                            Label("カレンダーファイル (.ics) を生成", systemImage: "calendar.badge.plus")
                        }
                    }

                    Button {
                        store.loadDemoData()
                    } label: {
                        Label("デモ課題を読み込む", systemImage: "sparkles")
                    }

                    Button(role: .destructive) {
                        showClearCompletedConfirm = true
                    } label: {
                        Label("完了済みの課題を一括削除", systemImage: "trash")
                    }

                    Button(role: .destructive) {
                        showClearCookiesConfirm = true
                    } label: {
                        Label("Teams のログイン状態をリセット", systemImage: "person.crop.circle.badge.xmark")
                    }
                }

                Section("アプリ情報") {
                    HStack {
                        Text("バージョン")
                        Spacer()
                        Text("1.0.0")
                            .foregroundColor(.secondary)
                    }
                    HStack {
                        Text("データ保存先")
                        Spacer()
                        Text("端末内ローカルのみ")
                            .foregroundColor(.secondary)
                    }
                }
            }
            .navigationTitle("設定")
            .onAppear {
                icsShareURL = store.exportICSFileURL()
                notif.refreshAuthorizationStatus()
            }
            .onChange(of: store.tasks) { _ in
                icsShareURL = store.exportICSFileURL()
            }
            .confirmationDialog("完了済みの課題をすべて削除しますか？", isPresented: $showClearCompletedConfirm, titleVisibility: .visible) {
                Button("すべて削除", role: .destructive) {
                    store.clearCompletedTasks()
                }
                Button("キャンセル", role: .cancel) {}
            }
            .confirmationDialog("内蔵ブラウザの Teams ログイン情報とキャッシュを削除しますか？", isPresented: $showClearCookiesConfirm, titleVisibility: .visible) {
                Button("リセットする", role: .destructive) {
                    Task {
                        await TeamsWebController.clearWebsiteData()
                        store.showToast("Teams のログイン状態をリセットしました")
                    }
                }
                Button("キャンセル", role: .cancel) {}
            }
        }
    }

    private func toggleNotificationHour(_ hours: Int) {
        var set = Set(store.settings.notifyBeforeHours)
        if set.contains(hours) {
            set.remove(hours)
        } else {
            set.insert(hours)
        }
        store.settings.notifyBeforeHours = Array(set).sorted(by: >)
        store.persist()
    }
}
