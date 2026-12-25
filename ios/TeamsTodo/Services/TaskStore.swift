import Foundation
import SwiftUI

enum TodoFilterView: String, CaseIterable, Identifiable {
    case all
    case urgent
    case overdue
    case week
    case completed

    var id: String { rawValue }

    var label: String {
        switch self {
        case .all: return "未完了"
        case .urgent: return "48時間以内"
        case .overdue: return "期限切れ"
        case .week: return "今週中"
        case .completed: return "完了済み"
        }
    }
}

enum TodoSortOption: String, CaseIterable, Identifiable {
    case dueDate
    case priority
    case course

    var id: String { rawValue }

    var label: String {
        switch self {
        case .dueDate: return "期限が近い順"
        case .priority: return "優先度順"
        case .course: return "教科名順"
        }
    }
}

@MainActor
final class TaskStore: ObservableObject {
    @Published var tasks: [AssignmentTask] = []
    @Published var settings: AppSettings = AppSettings()
    @Published var syncMeta: SyncMeta = SyncMeta()
    @Published var toastMessage: String? = nil

    private var classMap: [String: String] = [:]
    private var toastDismissTask: Task<Void, Never>?

    private let tasksKey = "teams_todo_tasks_v1"
    private let settingsKey = "teams_todo_settings_v1"
    private let syncMetaKey = "teams_todo_sync_meta_v1"
    private let classMapKey = "teams_todo_class_map_v1"

    private let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        return e
    }()

    private let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return d
    }()

    init() {
        loadFromStorage()
    }

    // MARK: - Persistence

    private func loadFromStorage() {
        let defaults = UserDefaults.standard
        if let data = defaults.data(forKey: tasksKey),
           let decoded = try? decoder.decode([AssignmentTask].self, from: data) {
            tasks = decoded
        }
        if let data = defaults.data(forKey: settingsKey),
           let decoded = try? decoder.decode(AppSettings.self, from: data) {
            settings = decoded
        }
        if let data = defaults.data(forKey: syncMetaKey),
           let decoded = try? decoder.decode(SyncMeta.self, from: data) {
            syncMeta = decoded
        }
        if let savedMap = defaults.dictionary(forKey: classMapKey) as? [String: String] {
            classMap = savedMap
        }
    }

    func persist() {
        let defaults = UserDefaults.standard
        if let data = try? encoder.encode(tasks) {
            defaults.set(data, forKey: tasksKey)
        }
        if let data = try? encoder.encode(settings) {
            defaults.set(data, forKey: settingsKey)
        }
        if let data = try? encoder.encode(syncMeta) {
            defaults.set(data, forKey: syncMetaKey)
        }
        defaults.set(classMap, forKey: classMapKey)

        NotificationManager.shared.rescheduleNotifications(for: tasks, settings: settings)
    }

    // MARK: - Toast

    func showToast(_ message: String) {
        toastDismissTask?.cancel()
        withAnimation(.easeOut(duration: 0.2)) {
            toastMessage = message
        }
        toastDismissTask = Task {
            try? await Task.sleep(nanoseconds: 2_800_000_000)
            guard !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.2)) {
                toastMessage = nil
            }
        }
    }

    // MARK: - Stats & Courses

    var overdueCount: Int {
        let now = Date()
        return tasks.filter { !$0.completed && $0.urgencyGroup(reference: now) == .overdue }.count
    }

    var soonCount: Int {
        let now = Date()
        return tasks.filter { $0.isDueWithin(hours: 24, reference: now) }.count
    }

    var remainingCount: Int {
        tasks.filter { !$0.completed }.count
    }

    var completedCount: Int {
        tasks.filter { $0.completed }.count
    }

    var completionRate: Double {
        guard !tasks.isEmpty else { return 0 }
        return Double(completedCount) / Double(tasks.count)
    }

    var allCourses: [String] {
        let set = Set(tasks.map { $0.course }.filter { !$0.isEmpty })
        return set.sorted { $0.localizedCompare($1) == .orderedAscending }
    }

    func activeCount(for course: String) -> Int {
        tasks.filter { !$0.completed && $0.course == course }.count
    }

    // MARK: - CRUD

    func toggleCompleted(id: String) {
        guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return }
        tasks[idx].completed.toggle()
        tasks[idx].completedAt = tasks[idx].completed ? Date() : nil
        tasks[idx].updatedAt = Date()
        persist()
    }

    func updateTask(_ updated: AssignmentTask) {
        guard let idx = tasks.firstIndex(where: { $0.id == updated.id }) else { return }
        var copy = updated
        copy.updatedAt = Date()
        tasks[idx] = copy
        persist()
    }

    func deleteTask(id: String) {
        tasks.removeAll { $0.id == id }
        persist()
        showToast("課題を削除しました")
    }

    func addManualTask(
        title: String,
        course: String,
        dueDate: Date?,
        priority: TaskPriority,
        notes: String
    ) {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let now = Date()
        let task = AssignmentTask(
            id: UUID().uuidString,
            externalId: nil,
            classId: nil,
            title: trimmed,
            course: course.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "個人タスク" : course.trimmingCharacters(in: .whitespacesAndNewlines),
            dueDate: dueDate,
            teamsStatus: .assigned,
            completed: false,
            completedAt: nil,
            priority: priority,
            instructions: "",
            points: nil,
            webUrl: nil,
            notes: notes.trimmingCharacters(in: .whitespacesAndNewlines),
            subtasks: [],
            source: .manual,
            createdAt: now,
            updatedAt: now,
            lastSyncedAt: nil
        )
        tasks.insert(task, at: 0)
        persist()
        showToast("新しいタスクを追加しました")
    }

    func clearCompletedTasks() {
        let count = completedCount
        guard count > 0 else {
            showToast("削除できる完了済み課題はありません")
            return
        }
        tasks.removeAll { $0.completed }
        persist()
        showToast("\(count)件の完了済み課題を削除しました")
    }

    // MARK: - Teams WebView Message Handling

    func handleWebMessage(body: Any) {
        guard let jsonString = body as? String,
              let data = jsonString.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = root["type"] as? String else {
            return
        }

        if type == "api_payload" {
            let kind = (root["kind"] as? String) ?? "assignments"
            guard let payload = root["payload"] else { return }

            let extractedClasses = AssignmentParser.extractClassMap(from: payload)
            if !extractedClasses.isEmpty {
                for (k, v) in extractedClasses { classMap[k] = v }
                // 未分類の既存タスクをクラスIDで補完
                var patched = false
                for idx in tasks.indices {
                    if let cid = tasks[idx].classId,
                       let resolved = classMap[cid],
                       tasks[idx].course == "未分類のクラス" {
                        tasks[idx].course = resolved
                        patched = true
                    }
                }
                if patched { persist() }
            }

            if kind == "classes" { return }

            let incoming = AssignmentParser.extractAssignments(from: payload, classMap: classMap)
            guard !incoming.isEmpty else { return }
            applySync(incoming: incoming, source: "API自動取得")
        } else if type == "dom_items" {
            guard let rawItems = root["items"] as? [[String: Any]], !rawItems.isEmpty else { return }
            let pageUrl = root["pageUrl"] as? String
            let incoming: [IncomingAssignment] = rawItems.compactMap { dict in
                guard let title = dict["title"] as? String, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    return nil
                }
                let course = (dict["course"] as? String) ?? "未分類のクラス"
                let dueText = dict["dueText"] as? String
                let statusRaw = dict["teamsStatus"] as? String
                let points = (dict["points"] as? NSNumber)?.doubleValue
                let webUrl = (dict["webUrl"] as? String) ?? pageUrl
                return IncomingAssignment(
                    externalId: nil,
                    classId: nil,
                    title: title,
                    course: course,
                    dueDate: AssignmentParser.parseDueDate(dueText),
                    teamsStatus: AssignmentParser.normalizeTeamsStatus(statusRaw),
                    instructions: "",
                    points: points,
                    webUrl: webUrl,
                    source: .teams
                )
            }
            guard !incoming.isEmpty else { return }
            applySync(incoming: incoming, source: "画面スキャン")
        }
    }

    private func applySync(incoming: [IncomingAssignment], source: String) {
        let result = AssignmentParser.mergeAssignments(existing: tasks, incoming: incoming)
        tasks = result.tasks
        syncMeta = SyncMeta(
            lastSyncAt: Date(),
            lastAddedCount: result.addedCount,
            lastUpdatedCount: result.updatedCount,
            lastSource: source
        )
        persist()

        if result.addedCount > 0 || result.updatedCount > 0 {
            var parts: [String] = []
            if result.addedCount > 0 { parts.append("新規 \(result.addedCount)件") }
            if result.updatedCount > 0 { parts.append("更新 \(result.updatedCount)件") }
            showToast("Teams 同期完了（\(parts.joined(separator: "・"))）")
        }
    }

    // MARK: - Demo Data

    func loadDemoData() {
        let now = Date()
        let h: (Double) -> Date = { now.addingTimeInterval($0 * 3600) }
        let demo: [IncomingAssignment] = [
            IncomingAssignment(
                externalId: "demo-001", classId: nil,
                title: "第8回レポート：B+木インデックスとクエリ最適化の比較実験",
                course: "データベースシステム論", dueDate: h(4.5), teamsStatus: .assigned,
                instructions: "PostgreSQL で 100 万件のテストデータを作成し、インデックス有無の実行計画を比較して PDF で提出してください。",
                points: 100, webUrl: "https://teams.microsoft.com/", source: .teams
            ),
            IncomingAssignment(
                externalId: "demo-002", classId: nil,
                title: "小テスト #6（フーリエ変換・ラプラス変換）",
                course: "応用数学 II", dueDate: h(-5), teamsStatus: .assigned,
                instructions: "第6章の演習問題 6.1〜6.5 の計算過程を PDF にしてアップロードしてください。",
                points: 30, webUrl: "https://teams.microsoft.com/", source: .teams
            ),
            IncomingAssignment(
                externalId: "demo-003", classId: nil,
                title: "グループ発表スライド提出：再生可能エネルギーの地域導入事例",
                course: "社会情報学ゼミ", dueDate: h(29), teamsStatus: .assigned,
                instructions: "15分発表＋5分質疑応答を想定したスライド。全員が課題ページから提出ボタンを押してください。",
                points: 50, webUrl: "https://teams.microsoft.com/", source: .teams
            ),
            IncomingAssignment(
                externalId: "demo-004", classId: nil,
                title: "Weekly Essay #10: Impact of Generative AI on Software Engineering",
                course: "Academic English III", dueDate: h(76), teamsStatus: .assigned,
                instructions: "Write a 450–600 word essay citing at least two peer-reviewed articles (APA 7th).",
                points: 20, webUrl: "https://teams.microsoft.com/", source: .teams
            ),
            IncomingAssignment(
                externalId: "demo-005", classId: nil,
                title: "プログラミング演習課題 5：並列ソートアルゴリズムの実装",
                course: "アルゴリズムとデータ構造", dueDate: h(120), teamsStatus: .assigned,
                instructions: "マルチスレッド対応のマージソートを実装し、ベンチマークグラフをまとめて ZIP 提出してください。",
                points: 100, webUrl: "https://teams.microsoft.com/", source: .teams
            ),
            IncomingAssignment(
                externalId: "demo-006", classId: nil,
                title: "第7回演習：正規化（第1〜ボイス・コッド正規形）",
                course: "データベースシステム論", dueDate: h(-48), teamsStatus: .submitted,
                instructions: "配布 ER 図を BCNF まで分解して提出。",
                points: 50, webUrl: "https://teams.microsoft.com/", source: .teams
            ),
        ]

        let result = AssignmentParser.mergeAssignments(existing: tasks, incoming: demo)
        tasks = result.tasks
        syncMeta = SyncMeta(
            lastSyncAt: now,
            lastAddedCount: result.addedCount,
            lastUpdatedCount: result.updatedCount,
            lastSource: "デモデータ"
        )
        persist()
        showToast("デモ課題を読み込みました（新規 \(result.addedCount)件）")
    }

    // MARK: - iCalendar (.ics) Export

    func exportICSFileURL() -> URL? {
        let escape: (String) -> String = { s in
            s.replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "\n", with: "\\n")
                .replacingOccurrences(of: ",", with: "\\,")
                .replacingOccurrences(of: ";", with: "\\;")
        }
        let utcFmt = DateFormatter()
        utcFmt.locale = Locale(identifier: "en_US_POSIX")
        utcFmt.timeZone = TimeZone(secondsFromGMT: 0)
        utcFmt.dateFormat = "yyyyMMdd'T'HHmmss'Z'"

        let nowStamp = utcFmt.string(from: Date())
        var lines = [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//Teams Assignment ToDo iOS//JP",
            "CALSCALE:GREGORIAN",
            "X-WR-CALNAME:Teams 課題 ToDo",
        ]

        for task in tasks where !task.completed {
            guard let due = task.dueDate else { continue }
            let start = due.addingTimeInterval(-1800)
            let summary = "[\(task.course)] \(task.title)"
            lines.append("BEGIN:VEVENT")
            lines.append("UID:\(escape(task.id))@teams-todo-ios")
            lines.append("DTSTAMP:\(nowStamp)")
            lines.append("DTSTART:\(utcFmt.string(from: start))")
            lines.append("DTEND:\(utcFmt.string(from: due))")
            lines.append("SUMMARY:\(escape(summary))")
            if !task.instructions.isEmpty || !task.notes.isEmpty {
                let desc = [task.instructions, task.notes].filter { !$0.isEmpty }.joined(separator: "\n")
                lines.append("DESCRIPTION:\(escape(desc))")
            }
            lines.append("END:VEVENT")
        }
        lines.append("END:VCALENDAR")

        let content = lines.joined(separator: "\r\n")
        let fileURL = FileManager.default.temporaryDirectory.appendingPathComponent("teams-assignments.ics")
        do {
            try content.write(to: fileURL, atomically: true, encoding: .utf8)
            return fileURL
        } catch {
            return nil
        }
    }
}
