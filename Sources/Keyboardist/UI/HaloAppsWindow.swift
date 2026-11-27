import AppKit

/// 冲击波的应用级开关：哪些 App 里出光、哪些不出。
enum HaloApps {
    private static let key = "haloDisabledApps"

    static var disabled: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: key) ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: key) }
    }

    static func isEnabled(_ bundleID: String?) -> Bool {
        guard let bundleID else { return true }
        return !disabled.contains(bundleID)
    }

    static func setEnabled(_ enabled: Bool, bundleID: String) {
        var set = disabled
        if enabled { set.remove(bundleID) } else { set.insert(bundleID) }
        disabled = set
    }
}

/// 「冲击波适用应用」窗口：一个 App 一行开关。
final class HaloAppsWindow {
    private var window: NSWindow?
    private var provider: (() -> [(id: String, name: String)])?

    func show(provider: @escaping () -> [(id: String, name: String)]) {
        self.provider = provider
        rebuild()
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func rebuild() {
        let apps = provider?() ?? []

        let w: NSWindow
        if let existing = window {
            w = existing
            for v in w.contentView?.subviews ?? [] { v.removeFromSuperview() }
        } else {
            w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 420, height: 460),
                         styleMask: [.titled, .closable, .resizable],
                         backing: .buffered, defer: false)
            w.title = "冲击波适用应用"
            w.isReleasedWhenClosed = false
            w.center()
            window = w
        }

        let content = NSView(frame: NSRect(x: 0, y: 0, width: 420, height: 460))

        let hint = NSTextField(labelWithString: "勾选 = 在这些 App 里出现冲击波")
        hint.frame = NSRect(x: 18, y: 424, width: 380, height: 18)
        hint.font = NSFont.systemFont(ofSize: 12)
        hint.textColor = .secondaryLabelColor
        content.addSubview(hint)

        let scroll = NSScrollView(frame: NSRect(x: 12, y: 56, width: 396, height: 360))
        scroll.hasVerticalScroller = true
        scroll.autoresizingMask = [.width, .height]
        scroll.drawsBackground = false

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 6
        stack.edgeInsets = NSEdgeInsets(top: 8, left: 8, bottom: 8, right: 8)
        stack.translatesAutoresizingMaskIntoConstraints = false

        let document = NSView()
        document.translatesAutoresizingMaskIntoConstraints = false
        document.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: document.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: document.trailingAnchor),
            stack.topAnchor.constraint(equalTo: document.topAnchor),
            stack.bottomAnchor.constraint(equalTo: document.bottomAnchor),
            document.widthAnchor.constraint(equalToConstant: 380),
        ])
        scroll.documentView = document

        for app in apps.sorted(by: { $0.name < $1.name }) {
            let box = NSButton(checkboxWithTitle: app.name, target: self, action: #selector(toggle(_:)))
            box.state = HaloApps.isEnabled(app.id) ? .on : .off
            box.identifier = NSUserInterfaceItemIdentifier(app.id)
            box.font = NSFont.systemFont(ofSize: 13)
            stack.addArrangedSubview(box)
        }

        if apps.isEmpty {
            let empty = NSTextField(labelWithString: "还没有记录到任何应用，先用一会儿再来。")
            empty.frame = NSRect(x: 20, y: 20, width: 360, height: 18)
            empty.textColor = .secondaryLabelColor
            stack.addArrangedSubview(empty)
        }

        content.addSubview(scroll)

        let allOn = NSButton(title: "全部开启", target: self, action: #selector(enableAll))
        allOn.frame = NSRect(x: 16, y: 16, width: 90, height: 28)
        allOn.bezelStyle = .rounded
        content.addSubview(allOn)

        let allOff = NSButton(title: "全部关闭", target: self, action: #selector(disableAll))
        allOff.frame = NSRect(x: 112, y: 16, width: 90, height: 28)
        allOff.bezelStyle = .rounded
        content.addSubview(allOff)

        w.contentView = content
    }

    @objc private func toggle(_ sender: NSButton) {
        guard let id = sender.identifier?.rawValue else { return }
        HaloApps.setEnabled(sender.state == .on, bundleID: id)
    }

    @objc private func enableAll() {
        HaloApps.disabled = []
        rebuild()
    }

    @objc private func disableAll() {
        let all = (provider?() ?? []).map(\.id)
        HaloApps.disabled = Set(all)
        rebuild()
    }
}
