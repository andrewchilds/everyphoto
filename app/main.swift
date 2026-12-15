// The macOS app: a window with a web view, and the Node server as a child process.
//
// The bundle (put together by scripts/build-app.sh) holds everything the server needs:
//   Contents/Helpers/node                 the Node runtime
//   Contents/Helpers/everyphoto-vision    the Vision helper
//   Contents/Resources/server             the adapter-node build and its native modules
//   Contents/Resources/models             the face model
//
// To work on the UI with hot reload, point the app at a dev server instead of its own:
//   open dist/Everyphoto.app --args -devURL http://127.0.0.1:41733

import AppKit
import WebKit

/// The port is fixed because localStorage, where the view settings are kept, belongs to the
/// origin, and the port is part of that. Another one is used only if this one is taken.
let preferredPort: UInt16 = 41734
let tokenCookie = "everyphoto_token"

// MARK: - Ports

/// Binds a loopback socket to the port (0 for any) and returns the port it got, or nil.
func bindLoopback(_ port: UInt16) -> UInt16? {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return nil }
    defer { close(fd) }
    var on: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
    var addr = loopback(port)
    let bound = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
    }
    guard bound == 0 else { return nil }
    var got = sockaddr_in()
    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    let named = withUnsafeMutablePointer(to: &got) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) }
    }
    return named == 0 ? UInt16(bigEndian: got.sin_port) : nil
}

func loopback(_ port: UInt16) -> sockaddr_in {
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    return addr
}

func accepts(_ port: UInt16) -> Bool {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }
    var addr = loopback(port)
    return withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
    } == 0
}

// MARK: - Server

final class Server {
    let port: UInt16
    let token: String
    let logURL: URL
    private let process = Process()
    /// Held open for as long as the app lives. The server exits when its end reaches the end.
    private let stdin = Pipe()
    private var stopping = false
    /// Called on the main queue if the server exits when nobody asked it to.
    var onUnexpectedExit: ((Int32) -> Void)?

    init() throws {
        guard let port = bindLoopback(preferredPort) ?? bindLoopback(0) else {
            throw NSError(domain: "Everyphoto", code: 1, userInfo: [NSLocalizedDescriptionKey: "No free port on 127.0.0.1."])
        }
        self.port = port

        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            throw NSError(domain: "Everyphoto", code: 2, userInfo: [NSLocalizedDescriptionKey: "Could not make a session token."])
        }
        token = bytes.map { String(format: "%02x", $0) }.joined()

        // One log per launch, with the one before kept beside it.
        let logs = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/Everyphoto")
        try FileManager.default.createDirectory(at: logs, withIntermediateDirectories: true)
        logURL = logs.appendingPathComponent("server.log")
        let previous = logs.appendingPathComponent("server.previous.log")
        try? FileManager.default.removeItem(at: previous)
        try? FileManager.default.moveItem(at: logURL, to: previous)
        FileManager.default.createFile(atPath: logURL.path, contents: nil)
        let log = try FileHandle(forWritingTo: logURL)

        let bundle = Bundle.main.bundleURL.appendingPathComponent("Contents")
        let server = bundle.appendingPathComponent("Resources/server")
        process.executableURL = bundle.appendingPathComponent("Helpers/node")
        process.arguments = [server.appendingPathComponent("build/index.js").path]
        process.currentDirectoryURL = server

        // What the app was launched with stays, so that EVERYPHOTO_DATA and the like still work.
        var env = ProcessInfo.processInfo.environment
        env["HOST"] = "127.0.0.1"
        env["PORT"] = String(port)
        env["ORIGIN"] = "http://127.0.0.1:\(port)"
        env["SHUTDOWN_TIMEOUT"] = "2"
        env["NODE_ENV"] = "production"
        env["EVERYPHOTO_APP"] = "1"
        env["EVERYPHOTO_TOKEN"] = token
        env["EVERYPHOTO_HELPER"] = bundle.appendingPathComponent("Helpers/everyphoto-vision").path
        env["EVERYPHOTO_FACE_MODEL"] = bundle.appendingPathComponent("Resources/models/w600k_r50.onnx").path
        process.environment = env

        process.standardInput = stdin
        process.standardOutput = log
        process.standardError = log
        process.terminationHandler = { [weak self] finished in
            DispatchQueue.main.async {
                guard let self, !self.stopping else { return }
                self.onUnexpectedExit?(finished.terminationStatus)
            }
        }
        try process.run()
    }

    var url: URL { URL(string: "http://127.0.0.1:\(port)/")! }

    /// Calls back on the main queue once the server accepts connections, or with false if it
    /// hasn't within the time or has exited.
    func whenReady(timeout: TimeInterval = 30, _ done: @escaping (Bool) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            let deadline = Date().addingTimeInterval(timeout)
            var ready = false
            while !ready && process.isRunning && Date() < deadline {
                ready = accepts(port)
                if !ready { usleep(50_000) }
            }
            DispatchQueue.main.async { done(ready) }
        }
    }

    /// Asks the server to shut down and waits for it; kills it if it takes too long.
    func stop() {
        guard process.isRunning else { return }
        stopping = true
        process.terminate()
        let deadline = Date().addingTimeInterval(5)
        while process.isRunning && Date() < deadline { usleep(50_000) }
        if process.isRunning { kill(process.processIdentifier, SIGKILL) }
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var server: Server?
    /// The page the web view shows: the server's, or a dev server's.
    private var home: URL!
    private var appearanceObservation: NSKeyValueObservation?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = makeMenu()

        let config = WKWebViewConfiguration()
        config.preferences.isElementFullscreenEnabled = true
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.isInspectable = true

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = "Everyphoto"
        window.minSize = NSSize(width: 640, height: 480)
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        // A black title bar: the window's background shows through it, and the dark appearance
        // makes the title and buttons light. The web view keeps following the system's
        // appearance, so the page's light and dark themes still work.
        window.titlebarAppearsTransparent = true
        window.backgroundColor = .black
        window.appearance = NSAppearance(named: .darkAqua)
        webView.appearance = NSApp.effectiveAppearance
        appearanceObservation = NSApp.observe(\.effectiveAppearance) { [weak self] app, _ in
            self?.webView.appearance = app.effectiveAppearance
        }
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        let dev = ProcessInfo.processInfo.environment["EVERYPHOTO_DEV_URL"] ?? UserDefaults.standard.string(forKey: "devURL")
        if let dev, let url = URL(string: dev) {
            home = url
            webView.load(URLRequest(url: url))
            return
        }

        do {
            let server = try Server()
            self.server = server
            home = server.url
            server.onUnexpectedExit = { [weak self] status in
                self?.fail("The Everyphoto server stopped (exit status \(status)).")
            }
            let cookie = HTTPCookie(properties: [
                .domain: "127.0.0.1", .path: "/", .name: tokenCookie, .value: server.token,
                .sameSitePolicy: HTTPCookieStringPolicy.sameSiteStrict,
                HTTPCookiePropertyKey("HttpOnly"): "TRUE",
            ])!
            // Both have to be done before the first request: the cookie in the store, and the
            // server listening.
            let group = DispatchGroup()
            var ready = false
            group.enter()
            config.websiteDataStore.httpCookieStore.setCookie(cookie) { group.leave() }
            group.enter()
            server.whenReady { ready = $0; group.leave() }
            group.notify(queue: .main) { [weak self] in
                guard let self else { return }
                if ready { self.webView.load(URLRequest(url: server.url)) } else { self.fail("The Everyphoto server did not start.") }
            }
        } catch {
            fail("The Everyphoto server could not be started: \(error.localizedDescription)")
        }
    }

    private var failed = false

    /// Says what went wrong, offers the log, and quits.
    private func fail(_ message: String) {
        guard !failed else { return }
        failed = true
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = message
        alert.informativeText = "The server log may say why."
        alert.addButton(withTitle: "Quit")
        if server != nil { alert.addButton(withTitle: "Show Log") }
        if alert.runModal() == .alertSecondButtonReturn { showLog(nil) }
        NSApp.terminate(nil)
    }

    // Indexing carries on with the window closed; the Dock icon brings it back.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { showWindow(nil) }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        server?.stop()
    }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: Menu

    private func makeMenu() -> NSMenu {
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
            let item = NSMenuItem()
            item.submenu = NSMenu(title: title)
            items.forEach { item.submenu!.addItem($0) }
            return item
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            return item
        }
        let sep = { NSMenuItem.separator() }

        let services = NSMenuItem(title: "Services", action: nil, keyEquivalent: "")
        services.submenu = NSMenu(title: "Services")
        NSApp.servicesMenu = services.submenu

        let windowMenu = menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            sep(),
            item("Everyphoto", #selector(showWindow(_:)), "0"),
        ])
        NSApp.windowsMenu = windowMenu.submenu

        let main = NSMenu()
        [
            menu("Everyphoto", [
                item("About Everyphoto", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
                sep(),
                services,
                sep(),
                item("Hide Everyphoto", #selector(NSApplication.hide(_:)), "h"),
                item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
                item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
                sep(),
                item("Quit Everyphoto", #selector(NSApplication.terminate(_:)), "q"),
            ]),
            menu("File", [
                item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
            ]),
            menu("Edit", [
                item("Undo", Selector(("undo:")), "z"),
                item("Redo", Selector(("redo:")), "z", [.command, .shift]),
                sep(),
                item("Cut", #selector(NSText.cut(_:)), "x"),
                item("Copy", #selector(NSText.copy(_:)), "c"),
                item("Paste", #selector(NSText.paste(_:)), "v"),
                item("Select All", #selector(NSText.selectAll(_:)), "a"),
            ]),
            menu("View", [
                item("Reload", #selector(reload(_:)), "r"),
                sep(),
                item("Back", #selector(WKWebView.goBack(_:)), "["),
                item("Forward", #selector(WKWebView.goForward(_:)), "]"),
                sep(),
                item("Actual Size", #selector(zoomReset(_:)), "0", [.command, .shift]),
                item("Zoom In", #selector(zoomIn(_:)), "+"),
                item("Zoom Out", #selector(zoomOut(_:)), "-"),
                sep(),
                item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
            ]),
            windowMenu,
            menu("Help", [
                item("Show Server Log", #selector(showLog(_:))),
            ]),
        ].forEach(main.addItem)
        return main
    }

    @objc func showWindow(_ sender: Any?) {
        window.makeKeyAndOrderFront(nil)
    }

    @objc func reload(_ sender: Any?) {
        // After a failed first load there is nothing to reload.
        if webView.url == nil { webView.load(URLRequest(url: home)) } else { webView.reload() }
    }

    @objc func zoomIn(_ sender: Any?) { webView.pageZoom = min(webView.pageZoom * 1.1, 3) }
    @objc func zoomOut(_ sender: Any?) { webView.pageZoom = max(webView.pageZoom / 1.1, 0.5) }
    @objc func zoomReset(_ sender: Any?) { webView.pageZoom = 1 }

    @objc func showLog(_ sender: Any?) {
        guard let log = server?.logURL else { return }
        NSWorkspace.shared.open(log)
    }

    // MARK: Navigation

    private func isOwn(_ url: URL) -> Bool {
        url.scheme == home.scheme && url.host == home.host && url.port == home.port
    }

    /// Pages that aren't the app's own, the Dropbox approval page for one, open in the browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, action.targetFrame?.isMainFrame ?? true else { return decisionHandler(.allow) }
        if isOwn(url) || url.scheme == "about" || url.scheme == "blob" { return decisionHandler(.allow) }
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
    }

    /// window.open and target="_blank": there is one window, so its own pages load in it.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if isOwn(url) { webView.load(action.request) } else { NSWorkspace.shared.open(url) }
        }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: Dialogs

    // A web view shows none of these by itself: without them, confirm() is always false.

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
