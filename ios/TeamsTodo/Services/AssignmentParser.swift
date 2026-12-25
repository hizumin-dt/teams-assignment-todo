import Foundation

struct MergeResult {
    let tasks: [AssignmentTask]
    let addedCount: Int
    let updatedCount: Int
}

enum AssignmentParser {
    static func fingerprint(course: String, title: String) -> String {
        let norm: (String) -> String = { s in
            s.precomposedStringWithCompatibilityMapping
                .lowercased()
                .replacingOccurrences(of: "[\\s\\u3000]+", with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return "\(norm(course))::\(norm(title))"
    }

    static func stripHTML(_ html: String) -> String {
        var s = html
        s = s.replacingOccurrences(of: "<br\\s*/?>", with: "\n", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: "</(p|div|li|h[1-6])>", with: "\n", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        let entities: [(String, String)] = [
            ("&nbsp;", " "),
            ("&amp;", "&"),
            ("&lt;", "<"),
            ("&gt;", ">"),
            ("&quot;", "\""),
            ("&#39;", "'"),
        ]
        for (k, v) in entities {
            s = s.replacingOccurrences(of: k, with: v)
        }
        s = s.replacingOccurrences(of: "\\n{3,}", with: "\n\n", options: .regularExpression)
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func normalizeTeamsStatus(_ raw: String?) -> TeamsStatus {
        let s = (raw ?? "").lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return .assigned }
        if s.contains("return") || s.contains("graded") || s.contains("返却") || s.contains("採点") {
            return .returned
        }
        if s.contains("submit") || s.contains("turned") || s.contains("completed") || s.contains("提出済") || s.contains("完了") {
            return .submitted
        }
        if s.contains("excuse") || s.contains("免除") {
            return .excused
        }
        if s.contains("draft") || s.contains("下書き") {
            return .draft
        }
        return .assigned
    }

    static func parseDueDate(_ raw: String?, reference now: Date = Date()) -> Date? {
        guard let raw else { return nil }
        let text = raw.precomposedStringWithCompatibilityMapping.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }

        // 1. ISO 8601 (with or without fractional seconds)
        let isoFrac = ISO8601DateFormatter()
        isoFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = isoFrac.date(from: text) { return d }

        let isoPlain = ISO8601DateFormatter()
        isoPlain.formatOptions = [.withInternetDateTime]
        if let d = isoPlain.date(from: text) { return d }

        // Time extraction helper
        let (hour, minute) = extractTime(from: text)
        let cal = Calendar.current
        let baseComps = cal.dateComponents([.year, .month, .day], from: now)
        let lower = text.lowercased()

        // 2. Relative Japanese / English terms
        if lower.contains("今日") || lower.contains("本日") || matches(lower, pattern: "\\btoday\\b") {
            return cal.date(from: DateComponents(year: baseComps.year, month: baseComps.month, day: baseComps.day, hour: hour, minute: minute))
        }
        if lower.contains("明日") || matches(lower, pattern: "\\btomorrow\\b") {
            if let nextDay = cal.date(byAdding: .day, value: 1, to: now) {
                let c = cal.dateComponents([.year, .month, .day], from: nextDay)
                return cal.date(from: DateComponents(year: c.year, month: c.month, day: c.day, hour: hour, minute: minute))
            }
        }
        if lower.contains("昨日") || matches(lower, pattern: "\\byesterday\\b") {
            if let prevDay = cal.date(byAdding: .day, value: -1, to: now) {
                let c = cal.dateComponents([.year, .month, .day], from: prevDay)
                return cal.date(from: DateComponents(year: c.year, month: c.month, day: c.day, hour: hour, minute: minute))
            }
        }

        // 3. YYYY年M月D日 / YYYY/M/D / YYYY-M-D
        if let groups = firstMatch(text, pattern: "(\\d{4})\\s*[年/\\-.]\\s*(\\d{1,2})\\s*[月/\\-.]\\s*(\\d{1,2})\\s*日?"),
           groups.count == 3,
           let y = Int(groups[0]), let m = Int(groups[1]), let d = Int(groups[2]) {
            return cal.date(from: DateComponents(year: y, month: m, day: d, hour: hour, minute: minute))
        }

        // 4. M月D日 / M/D (without year)
        if let groups = firstMatch(text, pattern: "(?:^|[^\\d])(\\d{1,2})\\s*[月/]\\s*(\\d{1,2})\\s*日?"),
           groups.count == 2,
           let m = Int(groups[0]), let d = Int(groups[1]),
           (1...12).contains(m), (1...31).contains(d),
           let baseYear = baseComps.year {
            var year = baseYear
            if let candidate = cal.date(from: DateComponents(year: year, month: m, day: d, hour: hour, minute: minute)),
               candidate.timeIntervalSince(now) < -180 * 86400 {
                year += 1
            }
            return cal.date(from: DateComponents(year: year, month: m, day: d, hour: hour, minute: minute))
        }

        // 5. English month names (Dec 28, 2026 / December 28)
        let monthMap: [String: Int] = [
            "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
            "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6,
            "jul": 7, "july": 7, "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9,
            "oct": 10, "october": 10, "nov": 11, "november": 11, "dec": 12, "december": 12
        ]
        if let groups = firstMatch(
            text,
            pattern: "\\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?"
        ), groups.count >= 2,
           let month = monthMap[groups[0].lowercased()],
           let day = Int(groups[1]),
           let baseYear = baseComps.year {
            var year = (groups.count >= 3 && !groups[2].isEmpty) ? (Int(groups[2]) ?? baseYear) : baseYear
            if groups.count < 3 || groups[2].isEmpty {
                if let candidate = cal.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)),
                   candidate.timeIntervalSince(now) < -180 * 86400 {
                    year += 1
                }
            }
            return cal.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute))
        }

        return nil
    }

    private static func extractTime(from text: String) -> (Int, Int) {
        if let g = firstMatch(text, pattern: "(\\d{1,2}):(\\d{2})\\s*(AM|PM)"),
           g.count == 3, let rawH = Int(g[0]), let m = Int(g[1]) {
            var h = rawH
            let period = g[2].uppercased()
            if period == "PM" && h < 12 { h += 12 }
            if period == "AM" && h == 12 { h = 0 }
            return (min(23, h), min(59, m))
        }
        if let g = firstMatch(text, pattern: "(午前|午後)\\s*(\\d{1,2})[:時](\\d{2})"),
           g.count == 3, let rawH = Int(g[1]), let m = Int(g[2]) {
            var h = rawH
            if g[0] == "午後" && h < 12 { h += 12 }
            if g[0] == "午前" && h == 12 { h = 0 }
            return (min(23, h), min(59, m))
        }
        if let g = firstMatch(text, pattern: "(\\d{1,2}):(\\d{2})"),
           g.count == 2, let h = Int(g[0]), let m = Int(g[1]) {
            return (min(23, h), min(59, m))
        }
        return (23, 59)
    }

    private static func matches(_ text: String, pattern: String) -> Bool {
        text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    private static func firstMatch(_ text: String, pattern: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return nil
        }
        let ns = text as NSString
        let range = NSRange(location: 0, length: ns.length)
        guard let match = regex.firstMatch(in: text, options: [], range: range) else { return nil }
        var out: [String] = []
        for idx in 1..<match.numberOfRanges {
            let r = match.range(at: idx)
            if r.location != NSNotFound {
                out.append(ns.substring(with: r))
            } else {
                out.append("")
            }
        }
        return out
    }

    // MARK: - API JSON Parsing

    static func extractClassMap(from json: Any) -> [String: String] {
        var map: [String: String] = [:]
        var list: [[String: Any]] = []

        if let arr = json as? [[String: Any]] {
            list = arr
        } else if let dict = json as? [String: Any] {
            if let val = dict["value"] as? [[String: Any]] {
                list = val
            } else if let cls = dict["classes"] as? [[String: Any]] {
                list = cls
            }
        }

        for item in list {
            let idVal = (item["id"] ?? item["classId"] ?? item["groupId"] ?? item["teamId"]).map { "\($0)" }
            let nameVal = (item["displayName"] ?? item["name"] ?? item["className"] ?? item["title"]) as? String
            if let id = idVal, !id.isEmpty, let name = nameVal?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
                map[id] = name
            }
        }
        return map
    }

    static func extractAssignments(from json: Any, classMap: [String: String]) -> [IncomingAssignment] {
        var mergedMap = classMap
        for (k, v) in extractClassMap(from: json) {
            mergedMap[k] = v
        }

        var candidates: [[String: Any]] = []

        func collect(_ node: Any, depth: Int) {
            guard depth <= 5 else { return }
            if let arr = node as? [Any] {
                for el in arr { collect(el, depth: depth + 1) }
                return
            }
            guard let dict = node as? [String: Any] else { return }

            let hasTitle = (dict["displayName"] as? String) != nil || (dict["title"] as? String) != nil
            let looksLikeAssignment = hasTitle && (
                dict["dueDateTime"] != nil ||
                dict["closeDateTime"] != nil ||
                dict["assignDateTime"] != nil ||
                dict["allowLateSubmissions"] != nil ||
                dict["submissions"] != nil ||
                dict["grading"] != nil
            )

            if looksLikeAssignment {
                candidates.append(dict)
                return
            }

            let containerKeys = ["value", "assignments", "items", "data", "results", "upcoming", "pastDue", "completed"]
            for key in containerKeys {
                if let child = dict[key] {
                    collect(child, depth: depth + 1)
                }
            }
        }

        collect(json, depth: 0)

        var seen = Set<String>()
        var results: [IncomingAssignment] = []

        for raw in candidates {
            guard let parsed = normalizeApiAssignment(raw, classMap: mergedMap) else { continue }
            let dedupKey = parsed.externalId ?? fingerprint(course: parsed.course, title: parsed.title)
            if seen.contains(dedupKey) { continue }
            seen.insert(dedupKey)
            results.append(parsed)
        }
        return results
    }

    private static func normalizeApiAssignment(_ item: [String: Any], classMap: [String: String]) -> IncomingAssignment? {
        let rawTitle = (item["displayName"] as? String) ?? (item["title"] as? String) ?? (item["name"] as? String) ?? ""
        let title = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return nil }

        var rawStatus: String? = item["submissionStatus"] as? String
        if rawStatus == nil, let subs = item["submissions"] as? [[String: Any]], let first = subs.first {
            rawStatus = first["status"] as? String
        }
        if rawStatus == nil {
            rawStatus = item["status"] as? String
        }
        if rawStatus == nil && item["submittedDateTime"] != nil {
            rawStatus = "submitted"
        }
        if rawStatus == nil && item["returnedDateTime"] != nil {
            rawStatus = "returned"
        }

        let teamsStatus = normalizeTeamsStatus(rawStatus)
        if teamsStatus == .draft { return nil }

        let classObj = item["class"] as? [String: Any]
        let classId = (item["classId"] ?? item["teamId"] ?? item["courseId"] ?? classObj?["id"]).map { "\($0)" }

        let courseCandidates: [String?] = [
            item["className"] as? String,
            item["courseName"] as? String,
            classObj?["displayName"] as? String,
            item["teamName"] as? String,
            classId.flatMap { classMap[$0] }
        ]
        let course = courseCandidates
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first(where: { !$0.isEmpty }) ?? "未分類のクラス"

        let dueString = (item["dueDateTime"] as? String)
            ?? (item["dueDate"] as? String)
            ?? (item["closeDateTime"] as? String)
            ?? (item["deadline"] as? String)
        let dueDate = parseDueDate(dueString)

        var instructionsRaw = ""
        if let str = item["instructions"] as? String {
            instructionsRaw = str
        } else if let obj = item["instructions"] as? [String: Any], let content = obj["content"] as? String {
            instructionsRaw = content
        } else if let desc = item["description"] as? String {
            instructionsRaw = desc
        }
        let instructions = String(stripHTML(instructionsRaw).prefix(1200))

        var points: Double? = nil
        if let grading = item["grading"] as? [String: Any], let maxP = grading["maxPoints"] as? NSNumber {
            points = maxP.doubleValue
        } else if let maxP = item["maxPoints"] as? NSNumber {
            points = maxP.doubleValue
        } else if let p = item["points"] as? NSNumber {
            points = p.doubleValue
        }

        let externalId = (item["id"] ?? item["assignmentId"]).map { "\($0)" }
        let webUrl = (item["webUrl"] as? String) ?? (item["url"] as? String) ?? (item["deepLink"] as? String)

        return IncomingAssignment(
            externalId: externalId,
            classId: classId,
            title: title,
            course: course,
            dueDate: dueDate,
            teamsStatus: teamsStatus,
            instructions: instructions,
            points: points,
            webUrl: webUrl,
            source: .teams
        )
    }

    // MARK: - Deduplicating Merge

    static func mergeAssignments(
        existing: [AssignmentTask],
        incoming: [IncomingAssignment],
        now: Date = Date()
    ) -> MergeResult {
        var tasks = existing
        var byExternalId: [String: Int] = [:]
        var byFingerprint: [String: Int] = [:]

        for (index, task) in tasks.enumerated() {
            if let ext = task.externalId { byExternalId[ext] = index }
            byFingerprint[fingerprint(course: task.course, title: task.title)] = index
        }

        var addedCount = 0
        var updatedCount = 0

        for item in incoming {
            let trimmedTitle = item.title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedTitle.isEmpty else { continue }

            let fp = fingerprint(course: item.course, title: trimmedTitle)
            let matchedIndex: Int? = {
                if let ext = item.externalId, let idx = byExternalId[ext] { return idx }
                return byFingerprint[fp]
            }()

            if let idx = matchedIndex {
                var prev = tasks[idx]
                let nextStatus = item.teamsStatus
                let nextCompleted = nextStatus.isCompletedInTeams ? true : prev.completed
                let nextCourse = (!item.course.isEmpty && item.course != "未分類のクラス")
                    ? item.course
                    : prev.course

                let changed = prev.title != trimmedTitle ||
                    prev.course != nextCourse ||
                    prev.dueDate != (item.dueDate ?? prev.dueDate) ||
                    prev.teamsStatus != nextStatus ||
                    prev.completed != nextCompleted ||
                    (item.webUrl != nil && prev.webUrl != item.webUrl) ||
                    (!item.instructions.isEmpty && prev.instructions.isEmpty)

                prev.externalId = item.externalId ?? prev.externalId
                prev.classId = item.classId ?? prev.classId
                prev.title = trimmedTitle
                prev.course = nextCourse
                prev.dueDate = item.dueDate ?? prev.dueDate
                prev.teamsStatus = nextStatus
                prev.completed = nextCompleted
                if nextCompleted && prev.completedAt == nil { prev.completedAt = now }
                if !item.instructions.isEmpty { prev.instructions = item.instructions }
                prev.points = item.points ?? prev.points
                prev.webUrl = item.webUrl ?? prev.webUrl
                prev.lastSyncedAt = now
                if changed { prev.updatedAt = now }

                tasks[idx] = prev
                if changed { updatedCount += 1 }
            } else {
                let completed = item.teamsStatus.isCompletedInTeams
                let created = AssignmentTask(
                    id: UUID().uuidString,
                    externalId: item.externalId,
                    classId: item.classId,
                    title: trimmedTitle,
                    course: item.course.isEmpty ? "未分類のクラス" : item.course,
                    dueDate: item.dueDate,
                    teamsStatus: item.teamsStatus,
                    completed: completed,
                    completedAt: completed ? now : nil,
                    priority: .medium,
                    instructions: item.instructions,
                    points: item.points,
                    webUrl: item.webUrl,
                    notes: "",
                    subtasks: [],
                    source: item.source,
                    createdAt: now,
                    updatedAt: now,
                    lastSyncedAt: now
                )

                let newIdx = tasks.count
                tasks.append(created)
                if let ext = created.externalId { byExternalId[ext] = newIdx }
                byFingerprint[fingerprint(course: created.course, title: created.title)] = newIdx
                addedCount += 1
            }
        }

        return MergeResult(tasks: tasks, addedCount: addedCount, updatedCount: updatedCount)
    }
}
