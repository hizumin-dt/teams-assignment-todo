import SwiftUI

struct TodoListView: View {
    @EnvironmentObject var store: TaskStore
    let onOpenTeamsTab: (URL?) -> Void

    @State private var activeFilter: TodoFilterView = .all
    @State private var selectedCourse: String? = nil
    @State private var sortOption: TodoSortOption = .dueDate
    @State private var searchText: String = ""
    @State private var showAddSheet: Bool = false
    @State private var selectedTask: AssignmentTask? = nil

    private var filteredTasks: [AssignmentTask] {
        let now = Date()
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        let base = store.tasks.filter { task in
            switch activeFilter {
            case .completed:
                if !task.completed { return false }
            case .all:
                if task.completed { return false }
            case .urgent:
                if task.completed { return false }
                let g = task.urgencyGroup(reference: now)
                if g != .overdue && !task.isDueWithin(hours: 48, reference: now) { return false }
            case .overdue:
                if task.completed { return false }
                if task.urgencyGroup(reference: now) != .overdue { return false }
            case .week:
                if task.completed { return false }
                let g = task.urgencyGroup(reference: now)
                if ![UrgencyGroup.overdue, .today, .tomorrow, .week].contains(g) { return false }
            }

            if let course = selectedCourse, task.course != course {
                return false
            }

            if !q.isEmpty {
                let hay = "\(task.title) \(task.course) \(task.notes) \(task.instructions)".lowercased()
                if !hay.contains(q) { return false }
            }
            return true
        }

        return base.sorted { a, b in
            switch sortOption {
            case .priority:
                if a.priority.rank != b.priority.rank { return a.priority.rank < b.priority.rank }
            case .course:
                let cmp = a.course.localizedCompare(b.course)
                if cmp != .orderedSame { return cmp == .orderedAscending }
            case .dueDate:
                break
            }
            let da = a.dueDate ?? .distantFuture
            let db = b.dueDate ?? .distantFuture
            if da != db { return da < db }
            return a.title.localizedCompare(b.title) == .orderedAscending
        }
    }

    private var groupedTasks: [(UrgencyGroup, [AssignmentTask])] {
        let now = Date()
        let items = filteredTasks
        if sortOption != .dueDate || activeFilter == .completed {
            let group: UrgencyGroup = activeFilter == .completed ? .completed : .later
            return items.isEmpty ? [] : [(group, items)]
        }

        let dict = Dictionary(grouping: items) { $0.urgencyGroup(reference: now) }
        return UrgencyGroup.allCases.compactMap { group in
            guard let list = dict[group], !list.isEmpty else { return nil }
            return (group, list)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if store.tasks.isEmpty {
                    onboardingEmptyView
                } else {
                    taskListContent
                }
            }
            .navigationTitle("Teams 課題 ToDo")
            .searchable(text: $searchText, prompt: "課題・教科を検索")
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Menu {
                        Picker("並び順", selection: $sortOption) {
                            ForEach(TodoSortOption.allCases) { opt in
                                Text(opt.label).tag(opt)
                            }
                        }
                    } label: {
                        Image(systemName: "arrow.up.arrow.down.circle")
                    }
                    .accessibilityLabel("並び替え")
                }

                ToolbarItem(placement: .navigationBarTrailing) {
                    Button {
                        showAddSheet = true
                    } label: {
                        Image(systemName: "plus.circle.fill")
                    }
                    .accessibilityLabel("タスク追加")
                }
            }
            .sheet(isPresented: $showAddSheet) {
                AddTaskSheet(initialCourse: selectedCourse)
            }
            .sheet(item: $selectedTask) { task in
                TaskDetailSheet(
                    task: task,
                    onOpenTeamsURL: { url in
                        selectedTask = nil
                        onOpenTeamsTab(url)
                    }
                )
            }
        }
    }

    private var onboardingEmptyView: some View {
        ScrollView {
            VStack(spacing: 20) {
                Image(systemName: "checklist.checked")
                    .font(.system(size: 48, weight: .semibold))
                    .foregroundColor(.accentColor)
                    .padding(20)
                    .background(Color.accentColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 20))

                VStack(spacing: 8) {
                    Text("Teams の課題を自動で ToDo に")
                        .font(.title3.bold())
                    Text("学校の管理者権限や Azure 設定は不要です。「Teams同期」タブでサインインして課題画面を開くだけで自動取得されます。")
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                        .multilineTextAlignment(.center)
                }

                VStack(alignment: .leading, spacing: 8) {
                    Text("はじめ方")
                        .font(.subheadline.bold())
                    Label("下のボタンから「Teams同期」タブを開く", systemImage: "1.circle.fill")
                    Label("学校の Microsoft アカウントでサインイン", systemImage: "2.circle.fill")
                    Label("Teams の「課題」タブを開くと自動で取り込み", systemImage: "3.circle.fill")
                }
                .font(.footnote)
                .foregroundColor(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))

                VStack(spacing: 10) {
                    Button {
                        onOpenTeamsTab(URL(string: "https://teams.microsoft.com/"))
                    } label: {
                        Label("Teams を開いて同期する", systemImage: "arrow.triangle.2.circlepath")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)

                    Button {
                        store.loadDemoData()
                    } label: {
                        Text("デモ課題を読み込んで試す")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                }
            }
            .padding(24)
        }
        .background(Color(.systemGroupedBackground))
    }

    private var taskListContent: some View {
        List {
            // サマリーカード
            Section {
                summaryStrip
                    .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
                    .listRowBackground(Color.clear)
            }

            // ビュー＆教科フィルタチップ
            Section {
                VStack(alignment: .leading, spacing: 10) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(TodoFilterView.allCases) { view in
                                filterChip(
                                    title: view.label,
                                    isSelected: activeFilter == view,
                                    dotColor: nil
                                ) {
                                    activeFilter = view
                                }
                            }
                        }
                        .padding(.horizontal, 2)
                    }

                    if !store.allCourses.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                filterChip(
                                    title: "すべての教科",
                                    isSelected: selectedCourse == nil,
                                    dotColor: nil
                                ) {
                                    selectedCourse = nil
                                }
                                ForEach(store.allCourses, id: \.self) { course in
                                    let count = store.activeCount(for: course)
                                    filterChip(
                                        title: count > 0 ? "\(course) (\(count))" : course,
                                        isSelected: selectedCourse == course,
                                        dotColor: CourseColorPalette.color(for: course)
                                    ) {
                                        selectedCourse = (selectedCourse == course) ? nil : course
                                    }
                                }
                            }
                            .padding(.horizontal, 2)
                        }
                    }
                }
                .listRowInsets(EdgeInsets(top: 2, leading: 0, bottom: 4, trailing: 0))
                .listRowBackground(Color.clear)
            }

            if groupedTasks.isEmpty {
                Section {
                    VStack(spacing: 8) {
                        Image(systemName: "checkmark.seal")
                            .font(.largeTitle)
                            .foregroundColor(.accentColor)
                        Text("該当する課題はありません")
                            .font(.headline)
                        Text("フィルタを変えるか、Teams同期タブで最新課題を取得してください。")
                            .font(.footnote)
                            .foregroundColor(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 28)
                }
            } else {
                ForEach(groupedTasks, id: \.0.id) { group, items in
                    Section {
                        ForEach(items) { task in
                            TaskRowView(task: task) {
                                store.toggleCompleted(id: task.id)
                            }
                            .contentShape(Rectangle())
                            .onTapGesture {
                                selectedTask = task
                            }
                            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                Button {
                                    store.toggleCompleted(id: task.id)
                                } label: {
                                    Label(task.completed ? "未完了" : "完了", systemImage: task.completed ? "arrow.uturn.backward" : "checkmark")
                                }
                                .tint(.accentColor)
                            }
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                Button(role: .destructive) {
                                    store.deleteTask(id: task.id)
                                } label: {
                                    Label("削除", systemImage: "trash")
                                }
                            }
                        }
                    } header: {
                        HStack {
                            Text(sortOption == .dueDate ? group.title : "課題一覧")
                                .foregroundColor(sortOption == .dueDate ? group.titleColor : .secondary)
                                .font(.caption.weight(.bold))
                            Spacer()
                            Text("\(items.count)件")
                                .font(.caption2.monospacedDigit())
                                .foregroundColor(.secondary)
                        }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
    }

    private var summaryStrip: some View {
        HStack(spacing: 10) {
            summaryTile(title: "期限切れ", value: "\(store.overdueCount)", tint: .red)
            summaryTile(title: "24h以内", value: "\(store.soonCount)", tint: .orange)
            summaryTile(title: "未完了", value: "\(store.remainingCount)", tint: .primary)
            summaryTile(title: "完了率", value: "\(Int(round(store.completionRate * 100)))%", tint: .accentColor)
        }
    }

    private func summaryTile(title: String, value: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(.caption2)
                .foregroundColor(.secondary)
            Text(value)
                .font(.title3.bold().monospacedDigit())
                .foregroundColor(tint)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 11)
        .padding(.vertical, 10)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
    }

    private func filterChip(title: String, isSelected: Bool, dotColor: Color?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let dotColor {
                    Circle()
                        .fill(dotColor)
                        .frame(width: 7, height: 7)
                }
                Text(title)
                    .font(.caption.weight(isSelected ? .semibold : .medium))
                    .lineLimit(1)
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 6)
            .foregroundColor(isSelected ? .white : .primary)
            .background(
                Capsule()
                    .fill(isSelected ? Color.accentColor : Color(.secondarySystemGroupedBackground))
            )
        }
        .buttonStyle(.plain)
    }
}

private struct TaskRowView: View {
    let task: AssignmentTask
    let onToggle: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Button(action: onToggle) {
                Image(systemName: task.completed ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 22))
                    .foregroundColor(task.completed ? .accentColor : .secondary)
            }
            .buttonStyle(.plain)
            .padding(.top, 1)

            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(task.title)
                        .font(.subheadline.weight(.semibold))
                        .strikethrough(task.completed)
                        .foregroundColor(task.completed ? .secondary : .primary)
                        .lineLimit(2)

                    if task.priority == .high && !task.completed {
                        Image(systemName: "star.fill")
                            .font(.caption2)
                            .foregroundColor(.orange)
                    }
                }

                HStack(spacing: 6) {
                    let courseColor = CourseColorPalette.color(for: task.course)
                    HStack(spacing: 4) {
                        Circle()
                            .fill(courseColor)
                            .frame(width: 6, height: 6)
                        Text(task.course)
                            .lineLimit(1)
                    }
                    .font(.caption2.weight(.medium))
                    .foregroundColor(courseColor)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(courseColor.opacity(0.14), in: Capsule())

                    if let statusLabel = task.teamsStatus.badgeLabel {
                        Text(statusLabel)
                            .font(.caption2.weight(.medium))
                            .foregroundColor(.green)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.green.opacity(0.14), in: Capsule())
                    }

                    if !task.subtasks.isEmpty {
                        let done = task.subtasks.filter(\.done).count
                        Text("\(done)/\(task.subtasks.count)")
                            .font(.caption2.monospacedDigit())
                            .foregroundColor(.secondary)
                    }
                }

                if !task.completed {
                    let cd = DueCountdown.compute(dueDate: task.dueDate)
                    HStack(spacing: 6) {
                        Text(cd.label)
                            .font(.caption2.weight(.bold).monospacedDigit())
                            .foregroundColor(cd.tone.foreground)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(cd.tone.background, in: RoundedRectangle(cornerRadius: 6))

                        if task.dueDate != nil {
                            Text(cd.exact)
                                .font(.caption2)
                                .foregroundColor(.secondary)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 4)
    }
}
