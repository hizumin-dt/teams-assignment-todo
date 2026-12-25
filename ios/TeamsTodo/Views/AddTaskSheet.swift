import SwiftUI

struct AddTaskSheet: View {
    @EnvironmentObject var store: TaskStore
    @Environment(\.dismiss) private var dismiss

    @State private var title: String = ""
    @State private var course: String
    @State private var priority: TaskPriority = .medium
    @State private var hasDueDate: Bool = true
    @State private var dueDate: Date = Date().addingTimeInterval(24 * 3600)
    @State private var notes: String = ""

    init(initialCourse: String? = nil) {
        _course = State(initialValue: initialCourse ?? "")
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("タスク内容") {
                    TextField("タイトル（必須）", text: $title)
                    TextField("教科・カテゴリ（例：応用数学 II）", text: $course)

                    if !store.allCourses.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(store.allCourses, id: \.self) { existing in
                                    Button {
                                        course = existing
                                    } label: {
                                        Text(existing)
                                            .font(.caption)
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 5)
                                            .background(Color(.tertiarySystemFill), in: Capsule())
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }

                    Picker("優先度", selection: $priority) {
                        ForEach(TaskPriority.allCases) { p in
                            Text(p.label).tag(p)
                        }
                    }
                }

                Section("期限") {
                    Toggle("提出期限を設定", isOn: $hasDueDate)
                    if hasDueDate {
                        DatePicker("締切日時", selection: $dueDate, displayedComponents: [.date, .hourAndMinute])
                            .environment(\.locale, Locale(identifier: "ja_JP"))
                    }
                }

                Section("メモ（任意）") {
                    TextEditor(text: $notes)
                        .frame(minHeight: 80)
                }
            }
            .navigationTitle("タスクを追加")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("キャンセル") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("追加") {
                        store.addManualTask(
                            title: title,
                            course: course,
                            dueDate: hasDueDate ? dueDate : nil,
                            priority: priority,
                            notes: notes
                        )
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
