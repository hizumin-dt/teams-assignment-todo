import SwiftUI

struct TaskDetailSheet: View {
    @EnvironmentObject var store: TaskStore
    @Environment(\.dismiss) private var dismiss

    @State private var draft: AssignmentTask
    @State private var hasDueDate: Bool
    @State private var dueDateValue: Date
    @State private var newSubtaskText: String = ""
    @State private var showDeleteConfirm: Bool = false

    let onOpenTeamsURL: (URL?) -> Void

    init(task: AssignmentTask, onOpenTeamsURL: @escaping (URL?) -> Void) {
        _draft = State(initialValue: task)
        _hasDueDate = State(initialValue: task.dueDate != nil)
        _dueDateValue = State(initialValue: task.dueDate ?? Date().addingTimeInterval(24 * 3600))
        self.onOpenTeamsURL = onOpenTeamsURL
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("基本情報") {
                    Toggle("完了・提出済みにする", isOn: $draft.completed)

                    TextField("課題タイトル", text: $draft.title)

                    TextField("教科・クラス", text: $draft.course)

                    Picker("優先度", selection: $draft.priority) {
                        ForEach(TaskPriority.allCases) { p in
                            Text(p.label).tag(p)
                        }
                    }
                }

                Section("提出期限") {
                    Toggle("期限を設定", isOn: $hasDueDate)
                    if hasDueDate {
                        DatePicker("締切日時", selection: $dueDateValue, displayedComponents: [.date, .hourAndMinute])
                            .environment(\.locale, Locale(identifier: "ja_JP"))
                    }
                    if let points = draft.points {
                        HStack {
                            Text("配点")
                            Spacer()
                            Text("\(Int(points))点")
                                .foregroundColor(.secondary)
                        }
                    }
                }

                if !draft.instructions.isEmpty {
                    Section("Teams 課題の説明") {
                        Text(draft.instructions)
                            .font(.subheadline)
                            .foregroundColor(.secondary)
                            .textSelection(.enabled)
                    }
                }

                Section("サブタスク（作業チェックリスト）") {
                    ForEach($draft.subtasks) { $sub in
                        HStack(spacing: 10) {
                            Button {
                                sub.done.toggle()
                            } label: {
                                Image(systemName: sub.done ? "checkmark.square.fill" : "square")
                                    .foregroundColor(sub.done ? .accentColor : .secondary)
                            }
                            .buttonStyle(.plain)

                            Text(sub.text)
                                .strikethrough(sub.done)
                                .foregroundColor(sub.done ? .secondary : .primary)
                        }
                    }
                    .onDelete { offsets in
                        draft.subtasks.remove(atOffsets: offsets)
                    }

                    HStack {
                        TextField("例：下書きを作る、参考文献確認", text: $newSubtaskText)
                            .onSubmit { addSubtask() }
                        Button("追加") {
                            addSubtask()
                        }
                        .disabled(newSubtaskText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }

                Section("個人メモ（Teams 再同期で上書きされません）") {
                    TextEditor(text: $draft.notes)
                        .frame(minHeight: 90)
                }

                Section {
                    if let urlStr = draft.webUrl, let url = URL(string: urlStr) {
                        Button {
                            saveChanges()
                            onOpenTeamsURL(url)
                        } label: {
                            Label("アプリ内の Teams タブで開く", systemImage: "safari")
                        }
                    }

                    Button(role: .destructive) {
                        showDeleteConfirm = true
                    } label: {
                        Label("この課題を削除", systemImage: "trash")
                    }
                }
            }
            .navigationTitle("課題の詳細")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("閉じる") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        saveChanges()
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .confirmationDialog("この課題を ToDo から削除しますか？", isPresented: $showDeleteConfirm, titleVisibility: .visible) {
                Button("削除する", role: .destructive) {
                    store.deleteTask(id: draft.id)
                    dismiss()
                }
                Button("キャンセル", role: .cancel) {}
            }
        }
    }

    private func addSubtask() {
        let trimmed = newSubtaskText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        draft.subtasks.append(SubTask(text: trimmed))
        newSubtaskText = ""
    }

    private func saveChanges() {
        draft.dueDate = hasDueDate ? dueDateValue : nil
        draft.completedAt = draft.completed ? (draft.completedAt ?? Date()) : nil
        store.updateTask(draft)
    }
}
