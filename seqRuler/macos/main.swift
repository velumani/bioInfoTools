// SeqRuler for macOS: each window hosts the SeqRuler web interface from Resources/web.
// Adds native Open and Save dialogs, Finder "Open With" support, New Window (Cmd+N),
// Close File (Cmd+W) and a standard Edit menu.
import Cocoa
import WebKit

// One window and the web view it shows.
final class SeqWindow: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private(set) var window: NSWindow!
    private var configuration: WKWebViewConfiguration!
    private var webView: WKWebView!
    private var pageReady = false
    private var pendingFiles: [String] = []
    private let onClose: (SeqWindow) -> Void

    init(onClose: @escaping (SeqWindow) -> Void) {
        self.onClose = onClose
        super.init()

        configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "saveFile")
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false)
        window.title = "SeqRuler"
        window.minSize = NSSize(width: 820, height: 520)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = webView

        let webDirectory = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        webView.loadFileURL(webDirectory.appendingPathComponent("index.html"), allowingReadAccessTo: webDirectory)
    }

    // Files chosen in Finder ("Open With" or double-click) are handed to the page.
    func openFile(at path: String) {
        pendingFiles.append(path)
        if pageReady {
            sendPendingFiles()
        }
    }

    // Cmd+W closes the file in this window. A window with no file open is closed instead.
    func closeCurrentFile() {
        webView.evaluateJavaScript("window.seqRulerClose ? window.seqRulerClose() : 'empty'") { [weak self] result, _ in
            guard let self = self else { return }
            let state = result as? String
            if state != "closed" && state != "kept" {
                self.window.performClose(nil)
            }
        }
    }

    func windowWillClose(_ notification: Notification) {
        configuration.userContentController.removeScriptMessageHandler(forName: "saveFile")
        onClose(self)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageReady = true
        sendPendingFiles()
    }

    private func sendPendingFiles() {
        let paths = pendingFiles
        pendingFiles.removeAll()
        for path in paths {
            let url = URL(fileURLWithPath: path)
            guard let content = readText(url),
                  let data = try? JSONSerialization.data(withJSONObject: [url.lastPathComponent, content]),
                  let arguments = String(data: data, encoding: .utf8) else { continue }
            webView.evaluateJavaScript("window.seqRulerLoad(...\(arguments))", completionHandler: nil)
        }
    }

    private func readText(_ url: URL) -> String? {
        if let text = try? String(contentsOf: url, encoding: .utf8) {
            return text
        }
        return try? String(contentsOf: url, encoding: .isoLatin1)
    }

    // The page posts a file name and its text when the user asks to save.
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: String],
              let name = body["name"],
              let content = body["content"] else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let url = panel.url, let self = self else { return }
            do {
                try content.write(to: url, atomically: true, encoding: .utf8)
                let saved = self.jsonLiteral(url.lastPathComponent)
                self.webView.evaluateJavaScript("window.seqRulerSaved(\(saved))", completionHandler: nil)
            } catch {
                NSAlert(error: error).beginSheetModal(for: self.window, completionHandler: nil)
            }
        }
    }

    // File inputs in the page open a standard Open panel.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.beginSheetModal(for: window) { _ in
            completionHandler()
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }

    private func jsonLiteral(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let array = String(data: data, encoding: .utf8) else { return "\"\"" }
        return String(array.dropFirst().dropLast())
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var windows: [SeqWindow] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        _ = newWindow()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    // Files chosen in Finder go to the active window. Each further file gets a window of its own.
    func application(_ sender: NSApplication, openFiles filenames: [String]) {
        for (index, path) in filenames.enumerated() {
            let target = index == 0 ? (activeWindow() ?? newWindow()) : newWindow()
            target.openFile(at: path)
        }
        sender.reply(toOpenOrPrint: .success)
    }

    @objc private func newWindowAction(_ sender: Any?) {
        _ = newWindow()
    }

    @objc private func closeFileAction(_ sender: Any?) {
        activeWindow()?.closeCurrentFile()
    }

    private func newWindow() -> SeqWindow {
        let seq = SeqWindow { [weak self] closed in
            DispatchQueue.main.async {
                self?.windows.removeAll { $0 === closed }
            }
        }
        if let last = windows.last?.window {
            let top = last.cascadeTopLeft(from: NSPoint(x: last.frame.minX, y: last.frame.maxY))
            seq.window.setFrameTopLeftPoint(top)
        } else {
            seq.window.center()
        }
        windows.append(seq)
        seq.window.makeKeyAndOrderFront(nil)
        return seq
    }

    private func activeWindow() -> SeqWindow? {
        let key = NSApp.keyWindow?.sheetParent ?? NSApp.keyWindow ?? NSApp.mainWindow
        return windows.first { $0.window === key } ?? windows.last
    }

    private func buildMenu() {
        let mainMenu = NSMenu()

        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About SeqRuler", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Hide SeqRuler", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit SeqRuler", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        let fileItem = NSMenuItem()
        mainMenu.addItem(fileItem)
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(withTitle: "New Window", action: #selector(newWindowAction(_:)), keyEquivalent: "n").target = self
        fileMenu.addItem(withTitle: "Close File", action: #selector(closeFileAction(_:)), keyEquivalent: "w").target = self
        fileMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "W")
        fileItem.submenu = fileMenu

        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editItem.submenu = editMenu

        let windowItem = NSMenuItem()
        mainMenu.addItem(windowItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowItem.submenu = windowMenu

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
    }
}

let application = NSApplication.shared
let appDelegate = AppDelegate()
application.delegate = appDelegate
application.setActivationPolicy(.regular)
application.run()
