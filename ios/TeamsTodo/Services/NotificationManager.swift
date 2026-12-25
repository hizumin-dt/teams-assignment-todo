import Foundation
import UserNotifications

@MainActor
final class NotificationManager: ObservableObject {
    static let shared = NotificationManager()

    @Published var authorizationStatus: UNAuthorizationStatus = .notDetermined

    private init() {
        refreshAuthorizationStatus()
    }

    func refreshAuthorizationStatus() {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            Task { @MainActor in
                self.authorizationStatus = settings.authorizationStatus
            }
        }
    }

    func requestAuthorization() async -> Bool {
        do {
            let granted = try await UNUserNotificationCenter.current()
                .requestAuthorization(options: [.alert, .badge, .sound])
            refreshAuthorizationStatus()
            return granted
        } catch {
            return false
        }
    }

    /// 未完了の課題すべてに対して締切リマインダー通知を再スケジュールする
    func rescheduleNotifications(for tasks: [AssignmentTask], settings: AppSettings) {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()

        guard settings.notificationsEnabled else { return }

        let now = Date()
        let offsets = settings.notifyBeforeHours.sorted()
        var scheduledCount = 0

        // iOS のローカル通知上限（64件）を超えないよう期限が近い順に最大 60 件を予約
        let upcoming = tasks
            .filter { !$0.completed && ($0.dueDate ?? .distantPast) > now }
            .sorted { ($0.dueDate ?? .distantFuture) < ($1.dueDate ?? .distantFuture) }

        for task in upcoming {
            guard let due = task.dueDate else { continue }
            for hours in offsets {
                guard scheduledCount < 60 else { return }
                let fireDate = due.addingTimeInterval(-Double(hours) * 3600)
                guard fireDate > now.addingTimeInterval(30) else { continue }

                let content = UNMutableNotificationContent()
                content.title = "締切まであと \(hours)時間"
                content.subtitle = task.course
                content.body = task.title
                content.sound = .default

                let comps = Calendar.current.dateComponents(
                    [.year, .month, .day, .hour, .minute, .second],
                    from: fireDate
                )
                let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
                let req = UNNotificationRequest(
                    identifier: "teams_due_\(task.id)_\(hours)h",
                    content: content,
                    trigger: trigger
                )
                center.add(req)
                scheduledCount += 1
            }
        }
    }
}
