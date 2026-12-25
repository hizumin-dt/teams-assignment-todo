import Foundation
import SwiftUI

enum TaskPriority: String, Codable, CaseIterable, Identifiable {
    case high
    case medium
    case low

    var id: String { rawValue }

    var label: String {
        switch self {
        case .high: return "高（重要）"
        case .medium: return "中（通常）"
        case .low: return "低"
        }
    }

    var rank: Int {
        switch self {
        case .high: return 0
        case .medium: return 1
        case .low: return 2
        }
    }
}

enum TeamsStatus: String, Codable {
    case assigned
    case submitted
    case returned
    case excused
    case draft

    var isCompletedInTeams: Bool {
        self == .submitted || self == .returned || self == .excused
    }

    var badgeLabel: String? {
        switch self {
        case .submitted: return "Teams提出済"
        case .returned: return "返却済み"
        case .excused: return "免除"
        default: return nil
        }
    }
}

enum TaskSource: String, Codable {
    case teams
    case manual
}

enum UrgencyGroup: String, CaseIterable, Identifiable {
    case overdue
    case today
    case tomorrow
    case week
    case later
    case noDue
    case completed

    var id: String { rawValue }

    var title: String {
        switch self {
        case .overdue: return "期限切れ"
        case .today: return "今日が締切"
        case .tomorrow: return "明日が締切"
        case .week: return "今週中"
        case .later: return "来週以降"
        case .noDue: return "期限なし"
        case .completed: return "提出済み・完了"
        }
    }

    var titleColor: Color {
        switch self {
        case .overdue: return .red
        case .today, .tomorrow: return .orange
        default: return .secondary
        }
    }
}

struct SubTask: Identifiable, Codable, Equatable {
    var id: String = UUID().uuidString
    var text: String
    var done: Bool = false
}

struct AssignmentTask: Identifiable, Codable, Equatable {
    var id: String
    var externalId: String?
    var classId: String?
    var title: String
    var course: String
    var dueDate: Date?
    var teamsStatus: TeamsStatus
    var completed: Bool
    var completedAt: Date?
    var priority: TaskPriority
    var instructions: String
    var points: Double?
    var webUrl: String?
    var notes: String
    var subtasks: [SubTask]
    var source: TaskSource
    var createdAt: Date
    var updatedAt: Date
    var lastSyncedAt: Date?

    func urgencyGroup(reference now: Date = Date()) -> UrgencyGroup {
        if completed { return .completed }
        guard let due = dueDate else { return .noDue }
        if due < now { return .overdue }

        let cal = Calendar.current
        if cal.isDate(due, inSameDayAs: now) { return .today }
        if let tomorrow = cal.date(byAdding: .day, value: 1, to: now),
           cal.isDate(due, inSameDayAs: tomorrow) {
            return .tomorrow
        }
        if let weekEnd = cal.date(byAdding: .day, value: 7, to: cal.startOfDay(for: now)),
           due < weekEnd {
            return .week
        }
        return .later
    }

    func isDueWithin(hours: Double, reference now: Date = Date()) -> Bool {
        guard !completed, let due = dueDate else { return false }
        let diff = due.timeIntervalSince(now)
        return diff >= 0 && diff <= hours * 3600
    }
}

struct IncomingAssignment {
    var externalId: String?
    var classId: String?
    var title: String
    var course: String
    var dueDate: Date?
    var teamsStatus: TeamsStatus
    var instructions: String
    var points: Double?
    var webUrl: String?
    var source: TaskSource
}

enum DueTone {
    case danger
    case warning
    case info
    case neutral

    var foreground: Color {
        switch self {
        case .danger: return Color(red: 0.78, green: 0.14, blue: 0.14)
        case .warning: return Color(red: 0.74, green: 0.36, blue: 0.04)
        case .info: return Color(red: 0.11, green: 0.31, blue: 0.82)
        case .neutral: return .secondary
        }
    }

    var background: Color {
        switch self {
        case .danger: return Color.red.opacity(0.14)
        case .warning: return Color.orange.opacity(0.16)
        case .info: return Color.blue.opacity(0.14)
        case .neutral: return Color.secondary.opacity(0.12)
        }
    }
}

struct DueCountdown {
    let label: String
    let tone: DueTone
    let exact: String

    static func compute(dueDate: Date?, reference now: Date = Date()) -> DueCountdown {
        guard let due = dueDate else {
            return DueCountdown(label: "期限なし", tone: .neutral, exact: "期限未設定")
        }

        let exact = DateFormatters.fullJa.string(from: due)
        let diff = due.timeIntervalSince(now)
        let hourSec: TimeInterval = 3600
        let daySec: TimeInterval = 86400

        if diff < 0 {
            let absDiff = abs(diff)
            if absDiff < hourSec {
                let mins = max(1, Int(absDiff / 60))
                return DueCountdown(label: "\(mins)分超過", tone: .danger, exact: exact)
            } else if absDiff < daySec {
                let hrs = Int(absDiff / hourSec)
                return DueCountdown(label: "\(hrs)時間超過", tone: .danger, exact: exact)
            } else {
                let days = Int(absDiff / daySec)
                return DueCountdown(label: "\(days)日超過", tone: .danger, exact: exact)
            }
        }

        if diff < hourSec {
            let mins = max(1, Int(ceil(diff / 60)))
            return DueCountdown(label: "あと \(mins)分", tone: .danger, exact: exact)
        }
        if diff < daySec {
            let hrs = Int(diff / hourSec)
            let mins = Int((diff.truncatingRemainder(dividingBy: hourSec)) / 60)
            let label = (hrs < 6 && mins > 0) ? "あと \(hrs)時間\(mins)分" : "あと \(hrs)時間"
            return DueCountdown(label: label, tone: hrs < 6 ? .danger : .warning, exact: exact)
        }
        let days = Int(diff / daySec)
        if days == 1 {
            return DueCountdown(label: "明日 \(DateFormatters.hm.string(from: due))", tone: .warning, exact: exact)
        }
        if days <= 7 {
            return DueCountdown(label: "あと \(days)日", tone: .info, exact: exact)
        }
        return DueCountdown(label: DateFormatters.shortMdHm.string(from: due), tone: .neutral, exact: exact)
    }
}

enum DateFormatters {
    static let fullJa: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ja_JP")
        f.dateFormat = "yyyy/M/d (E) HH:mm"
        return f
    }()

    static let hm: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ja_JP")
        f.dateFormat = "HH:mm"
        return f
    }()

    static let shortMdHm: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ja_JP")
        f.dateFormat = "M/d HH:mm"
        return f
    }()
}

enum CourseColorPalette {
    private static let swatches: [Color] = [
        Color(red: 0.05, green: 0.58, blue: 0.53), // teal
        Color(red: 0.15, green: 0.39, blue: 0.92), // blue
        Color(red: 0.85, green: 0.47, blue: 0.02), // amber
        Color(red: 0.88, green: 0.11, blue: 0.28), // rose
        Color(red: 0.09, green: 0.64, blue: 0.29), // emerald
        Color(red: 0.39, green: 0.45, blue: 0.55), // slate
        Color(red: 0.92, green: 0.35, blue: 0.05), // orange
        Color(red: 0.03, green: 0.57, blue: 0.70), // cyan
        Color(red: 0.40, green: 0.64, blue: 0.05), // lime
        Color(red: 0.31, green: 0.27, blue: 0.90), // indigo
    ]

    static func color(for courseName: String) -> Color {
        let normalized = courseName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return swatches[5] }
        var hash: UInt32 = 0x811c9dc5
        for scalar in normalized.unicodeScalars {
            hash ^= scalar.value
            hash = hash &* 0x01000193
        }
        return swatches[Int(hash % UInt32(swatches.count))]
    }
}

enum AppThemeOption: String, Codable, CaseIterable, Identifiable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var label: String {
        switch self {
        case .system: return "システム連動"
        case .light: return "ライト"
        case .dark: return "ダーク"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

struct AppSettings: Codable, Equatable {
    var theme: AppThemeOption = .system
    var notificationsEnabled: Bool = true
    var notifyBeforeHours: [Int] = [24, 3, 1]
    var preferDesktopTeams: Bool = true
}

struct SyncMeta: Codable, Equatable {
    var lastSyncAt: Date?
    var lastAddedCount: Int = 0
    var lastUpdatedCount: Int = 0
    var lastSource: String = ""
}
