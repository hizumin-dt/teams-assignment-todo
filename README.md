# Teams 課題 ToDo（iOS IPA / Chrome 拡張機能）

Microsoft Teams の課題を自動で取り込み、提出期限のカウントダウン・教科別フィルタ・締切リマインダー通知まで一括管理するアプリです。
学校のテナントで **管理者権限や Azure アプリ登録が制限されている環境でも動作** します。

---

## iPhone / iPad へのインストール方法（iLoader / SideStore）

GitHub Actions が自動で未署名 `.ipa`（`TeamsTodo.ipa`）をビルドして公開しています。

1. このリポジトリの **[Releases（latest）](https://github.com/hizumin-dt/teams-assignment-todo/releases/tag/latest)** または **[Actions タブ](https://github.com/hizumin-dt/teams-assignment-todo/actions)** から `TeamsTodo.ipa` をダウンロードします。
2. **iLoader**（または SideStore / AltStore）を起動し、ダウンロードした `TeamsTodo.ipa` を選択して iPhone / iPad へインストールします。
3. アプリ起動後、下の **「Teams同期」タブ** で学校の Microsoft アカウントにサインインし、左メニューの **「課題」** を開くと自動的に ToDo リストへ取り込まれます。

---

## 主な機能（iOS アプリ）

- **内蔵ブラウザによる自動同期（API 監視＋DOM スキャン）**
  - Teams Web 版（`teams.microsoft.com` / `assignments.onenote.com` 等）の課題 API レスポンスを全 iframe 対象で自動傍受。
  - デスクトップ版 User-Agent を標準有効化し、iPhone でも「Teams アプリをインストールしてください」画面を回避して課題一覧を表示可能。
- **重複排除 & ステータス自動反映**
  - 何度同期しても重複登録されず、Teams 側で「提出済み」「返却済み」になった課題は自動で完了へ更新。
  - ユーザーが追加した **個人メモ・サブタスク・優先度** は再同期で上書きされません。
- **期限タイムライン & 教科別フィルタ**
  - 期限切れ・今日・明日・今週中・来週以降に自動グルーピングし、残り時間を動的表示。
  - 教科（クラス）ごとに自動カラー割り当て＆ワンタップ絞り込み。
- **ローカル締切リマインダー通知 & カレンダー連携**
  - `UNUserNotificationCenter` で締切の 24時間前・6時間前・3時間前・1時間前（設定可）に通知。
  - `.ics`（iCalendar）共有機能で iOS 標準カレンダーへ登録可能。
- **完全ローカル保存**
  - 課題データ・認証セッションはすべて端末内にのみ保存され、外部サーバーへ送信されません。

---

## PC ブラウザ版（Chrome / Edge 拡張機能）

`chrome-extension/` フォルダにビルド不要の Chrome / Edge 拡張機能（Manifest V3）も同梱しています。
`chrome://extensions/`（または `edge://extensions/`）でデベロッパーモードをオンにし、`chrome-extension` フォルダを読み込んで利用できます。
