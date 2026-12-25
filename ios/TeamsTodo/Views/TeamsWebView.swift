import SwiftUI
import WebKit

/// WKUserContentController の強参照リークを防ぐプロキシ
final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var delegate: WKScriptMessageHandler?

    init(delegate: WKScriptMessageHandler) {
        self.delegate = delegate
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        delegate?.userContentController(userContentController, didReceive: message)
    }
}

@MainActor
final class TeamsWebController: NSObject, ObservableObject {
    @Published var canGoBack: Bool = false
    @Published var canGoForward: Bool = false
    @Published var isLoading: Bool = false
    @Published var estimatedProgress: Double = 0
    @Published var currentTitle: String = "Microsoft Teams"

    weak var webView: WKWebView?
    var onMessage: ((Any) -> Void)?

    private var observations: [NSKeyValueObservation] = []

    func attach(webView: WKWebView) {
        self.webView = webView
        observations = [
            webView.observe(\.canGoBack, options: [.new]) { [weak self] wv, _ in
                Task { @MainActor in self?.canGoBack = wv.canGoBack }
            },
            webView.observe(\.canGoForward, options: [.new]) { [weak self] wv, _ in
                Task { @MainActor in self?.canGoForward = wv.canGoForward }
            },
            webView.observe(\.isLoading, options: [.new]) { [weak self] wv, _ in
                Task { @MainActor in self?.isLoading = wv.isLoading }
            },
            webView.observe(\.estimatedProgress, options: [.new]) { [weak self] wv, _ in
                Task { @MainActor in self?.estimatedProgress = wv.estimatedProgress }
            },
            webView.observe(\.title, options: [.new]) { [weak self] wv, _ in
                Task { @MainActor in
                    if let t = wv.title, !t.isEmpty { self?.currentTitle = t }
                }
            },
        ]
    }

    func load(url: URL) {
        webView?.load(URLRequest(url: url))
    }

    func reload() {
        webView?.reload()
    }

    func goBack() {
        webView?.goBack()
    }

    func goForward() {
        webView?.goForward()
    }

    func triggerDomScan() {
        webView?.evaluateJavaScript("window.__teamsTodoScanDomNow && window.__teamsTodoScanDomNow();", completionHandler: nil)
    }

    static func clearWebsiteData() async {
        let store = WKWebsiteDataStore.default()
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        await store.removeData(ofTypes: types, modifiedSince: .distantPast)
    }
}

extension TeamsWebController: WKScriptMessageHandler {
    nonisolated func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == TeamsScripts.messageHandlerName else { return }
        let body = message.body
        Task { @MainActor in
            self.onMessage?(body)
        }
    }
}

extension TeamsWebController: WKNavigationDelegate, WKUIDelegate {
    nonisolated func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        // Microsoft OAuth サインイン時のポップアップを同一 WebView 内で開く
        if navigationAction.targetFrame == nil {
            webView.load(navigationAction.request)
        }
        return nil
    }
}

struct TeamsWebViewRepresentable: UIViewRepresentable {
    @ObservedObject var controller: TeamsWebController
    let preferDesktopMode: Bool
    let initialURL: URL

    private static let desktopSafariUA =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15"

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true

        let prefs = WKWebpagePreferences()
        prefs.allowsContentJavaScript = true
        prefs.preferredContentMode = preferDesktopMode ? .desktop : .mobile
        config.defaultWebpagePreferences = prefs

        let ucc = config.userContentController
        ucc.add(WeakScriptMessageHandler(delegate: controller), name: TeamsScripts.messageHandlerName)
        ucc.addUserScript(
            WKUserScript(
                source: TeamsScripts.networkInterceptorJS,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: false
            )
        )
        ucc.addUserScript(
            WKUserScript(
                source: TeamsScripts.domScannerJS,
                injectionTime: .atDocumentEnd,
                forMainFrameOnly: false
            )
        )

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = controller
        webView.uiDelegate = controller
        webView.allowsBackForwardNavigationGestures = true
        if preferDesktopMode {
            webView.customUserAgent = Self.desktopSafariUA
        }

        controller.attach(webView: webView)
        webView.load(URLRequest(url: initialURL))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        let targetUA = preferDesktopMode ? Self.desktopSafariUA : nil
        if uiView.customUserAgent != targetUA {
            uiView.customUserAgent = targetUA
            uiView.configuration.defaultWebpagePreferences.preferredContentMode = preferDesktopMode ? .desktop : .mobile
        }
    }
}

struct TeamsSyncView: View {
    @EnvironmentObject var store: TaskStore
    @StateObject private var controller = TeamsWebController()
    @Binding var requestedURL: URL?

    private let defaultTeamsURL = URL(string: "https://teams.microsoft.com/")!

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                // 同期ガイドバナー
                HStack(spacing: 8) {
                    Image(systemName: "bolt.horizontal.circle.fill")
                        .foregroundColor(.accentColor)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Teams の「課題」タブを開くと自動で ToDo に同期されます")
                            .font(.caption.weight(.medium))
                        if let last = store.syncMeta.lastSyncAt {
                            Text("最終同期: \(DateFormatters.shortMdHm.string(from: last))（\(store.syncMeta.lastSource)）")
                                .font(.caption2)
                                .foregroundColor(.secondary)
                        }
                    }
                    Spacer()
                    Button("今すぐスキャン") {
                        controller.triggerDomScan()
                        store.showToast("現在の画面から課題をスキャンしました")
                    }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color(.secondarySystemBackground))

                if controller.isLoading && controller.estimatedProgress < 1.0 {
                    ProgressView(value: controller.estimatedProgress)
                        .progressViewStyle(.linear)
                        .tint(.accentColor)
                }

                TeamsWebViewRepresentable(
                    controller: controller,
                    preferDesktopMode: store.settings.preferDesktopTeams,
                    initialURL: requestedURL ?? defaultTeamsURL
                )
            }
            .navigationTitle("Teams 同期")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItemGroup(placement: .navigationBarLeading) {
                    Button {
                        controller.goBack()
                    } label: {
                        Image(systemName: "chevron.backward")
                    }
                    .disabled(!controller.canGoBack)

                    Button {
                        controller.goForward()
                    } label: {
                        Image(systemName: "chevron.forward")
                    }
                    .disabled(!controller.canGoForward)
                }

                ToolbarItemGroup(placement: .navigationBarTrailing) {
                    Button {
                        controller.load(url: defaultTeamsURL)
                    } label: {
                        Image(systemName: "house")
                    }
                    .accessibilityLabel("Teams ホーム")

                    Button {
                        controller.reload()
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .accessibilityLabel("再読み込み")
                }
            }
            .onAppear {
                controller.onMessage = { body in
                    store.handleWebMessage(body: body)
                }
                if let url = requestedURL {
                    controller.load(url: url)
                    requestedURL = nil
                }
            }
            .onChange(of: requestedURL) { newURL in
                if let url = newURL {
                    controller.load(url: url)
                    requestedURL = nil
                }
            }
        }
    }
}
