import AegisKit
import SwiftUI

extension Font {
    /// App text: `size` is the point size at the default text size, scaled with the
    /// iPhone's Text Size setting (Settings › Display & Brightness › Text Size).
    static func app(_ size: CGFloat, weight: Font.Weight = .regular, design: Font.Design = .default) -> Font {
        // Bounded so the largest accessibility sizes don't break fixed-height controls.
        let scaled = UIFontMetrics.default.scaledValue(for: size)
        return .system(size: min(max(scaled, size * 0.8), size * 1.6), weight: weight, design: design)
    }
}

// Design tokens from the approved design canvas:
// neutral ink palette, one indigo accent, iOS 26 Liquid Glass surfaces.
extension Color {
    private static func dynamic(_ light: UInt32, _ dark: UInt32, lightAlpha: Double = 1, darkAlpha: Double = 1) -> Color {
        func ui(_ hex: UInt32, _ alpha: Double) -> UIColor {
            UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
                    blue: CGFloat(hex & 0xff) / 255, alpha: alpha)
        }
        return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? ui(dark, darkAlpha) : ui(light, lightAlpha) })
    }

    static let page = dynamic(0xffffff, 0x0e0e0f)
    static let fill2 = dynamic(0xf2f2f3, 0x1f1f21)
    static let fill3 = dynamic(0xe5e5e8, 0x2e2e31)
    static let grouped = dynamic(0xf2f2f7, 0x000000)
    static let cell = dynamic(0xffffff, 0x1c1c1e)
    static let text1 = dynamic(0x0d0d0d, 0xf4f4f5)
    static let text2 = dynamic(0x5c5c62, 0xa6a6ad)
    static let text3 = dynamic(0x6e6e74, 0x8e8e95)
    static let hair = dynamic(0x000000, 0xffffff, lightAlpha: 0.08, darkAlpha: 0.09)
    static let ink = dynamic(0x0d0d0d, 0xf4f4f5)
    static let onInk = dynamic(0xffffff, 0x0d0d0d)
    static let inkOff = dynamic(0xd4d4d8, 0x3a3a3e)
    static let code = dynamic(0xf6f6f7, 0x18181a)
    static let warn = dynamic(0xa84a06, 0xf5a524)
    /// The desktop's Full Access orange (`--warning`).
    static let fullAccess = dynamic(0xd97706, 0xfbbf24)
    static let warnBg = dynamic(0xf59e0b, 0xf59e0b, lightAlpha: 0.13, darkAlpha: 0.15)
    static let danger = dynamic(0xc4271c, 0xff6b5e)
    static let dangerBg = dynamic(0xdc2626, 0xff5046, lightAlpha: 0.07, darkAlpha: 0.12)
    static let success = dynamic(0x13784a, 0x4ade80)
    static let online = dynamic(0x22c55e, 0x22c55e)
    static let addBg = dynamic(0x22a05a, 0x2ea043, lightAlpha: 0.12, darkAlpha: 0.2)
    static let delBg = dynamic(0xdc3232, 0xf85149, lightAlpha: 0.1, darkAlpha: 0.18)
    static let add = dynamic(0x0f6b3a, 0x7ce7a8)
    static let del = dynamic(0xae2129, 0xff9088)

    /// A bot's face color by the desktop's name for it (src/shared/bots.ts and the
    /// --bot-* variables in src/ui/index.css). A name this build does not know is orange.
    static func bot(_ name: String) -> Color {
        switch name {
        case "amber": dynamic(0xc28f00, 0xc28f00)
        case "green": dynamic(0x36a558, 0x36a558)
        case "blue": dynamic(0x3986e4, 0x3986e4)
        case "purple": dynamic(0x9e66d7, 0x9e66d7)
        // Black on the dark page would be a hole: the face takes the ink there.
        case "black": dynamic(0x0d0d0d, 0xf4f4f5)
        case "berry": dynamic(0xc33769, 0xdb5584)
        case "indigo": dynamic(0x5058c7, 0x727bee)
        case "teal": dynamic(0x007e78, 0x159d93)
        case "clay": dynamic(0xa15336, 0xcc714f)
        case "lake": dynamic(0x08749d, 0x2297c2)
        case "moss": dynamic(0x637a23, 0x879e37)
        default: dynamic(0xe76444, 0xe76444)
        }
    }
    /// The eyes on a bot's face: white, and the page's dark where the face is the ink.
    static func botEyes(_ name: String) -> Color { name == "black" ? dynamic(0xffffff, 0x0d0d0d) : .white }
}

extension Font {
    static let mono = Font.app(13, design: .monospaced)
}

/// Provider marks, same artwork as the desktop ProviderIcon (template SVGs in the asset catalog).
let providerLabels: [String: String] = [
    "claude": "Claude", "codex": "Codex", "bubble": "Bubble", "kimi": "Kimi", "grok": "Grok",
    "opencode": "OpenCode", "pi": "Pi", "qoder": "Qoder", "deepseek": "DeepSeek", "devin": "Devin",
    "mimo": "MiMo", "minimax": "MiniMax", "antigravity": "Antigravity",
]
func providerLabel(_ id: String) -> String { providerLabels[id] ?? id }
let agentProviders = ["claude", "codex", "bubble", "devin", "mimo", "minimax"]
/// Agents a phone can start only on Macs that say they take them (newer Macs), in the picker's order.
let laterAgentProviders = ["antigravity"]

struct ProviderGlyph: View {
    let provider: String
    var size: CGFloat = 16

    var body: some View {
        if UIImage(named: "provider-\(provider)") != nil {
            Image("provider-\(provider)")
                .resizable()
                // These marks keep their brand colors, like on the desktop; the others take the text color.
                .renderingMode(["devin", "minimax", "antigravity", "deepseek", "qoder"].contains(provider) ? .original : .template)
                .aspectRatio(contentMode: .fit)
                .frame(width: size, height: size)
        } else {
            Text(String(providerLabel(provider).prefix(1)))
                .font(.app(size * 0.62, weight: .semibold))
                .frame(width: size, height: size)
                .background(Color.fill3, in: .rect(cornerRadius: 4))
        }
    }
}

/// Mirrors the desktop handoff route: source → target.
struct SessionGlyph: View {
    let provider: String
    let from: String?

    var body: some View {
        if let from, from != provider {
            HStack(spacing: 2) {
                ProviderGlyph(provider: from)
                Image(systemName: "arrow.right").font(.app(8, weight: .bold)).foregroundStyle(Color.text3)
                ProviderGlyph(provider: provider)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Handoff: \(providerLabel(from)) to \(providerLabel(provider))")
        } else {
            ProviderGlyph(provider: provider)
        }
    }
}

/// The desktop "working" shimmer on text.
struct Shimmer: ViewModifier {
    var active = true
    @State private var phase: CGFloat = -1

    func body(content: Content) -> some View {
        if active {
            content
                .foregroundStyle(Color.text2)
                .overlay {
                    GeometryReader { proxy in
                        LinearGradient(colors: [.clear, Color.text1.opacity(0.9), .clear], startPoint: .leading, endPoint: .trailing)
                            .frame(width: proxy.size.width * 0.6)
                            .offset(x: phase * proxy.size.width * 1.4)
                    }
                    .mask(content)
                }
                .onAppear {
                    withAnimation(.linear(duration: 1.6).repeatForever(autoreverses: false)) { phase = 1 }
                }
        } else {
            content
        }
    }
}

extension View {
    func shimmer(_ active: Bool = true) -> some View { modifier(Shimmer(active: active)) }
}

/// Small status dot (green when the Mac is online).
struct StatusDot: View {
    let online: Bool
    var body: some View {
        Circle().fill(online ? Color.online : Color.text3).frame(width: 6, height: 6)
    }
}

/// How far the window's safe area stops short of its trailing edge: the strip of status items
/// and toolbar buttons on an iPhone Duo's outer display. Read once by the shell, outside every
/// scroll view, so nothing that uses it feeds back into it.
/// The accent: the Mac's theme accent once it has said, the phone's own indigo before.
/// Read it from the environment (`\.accent`), which the root sets from the open Mac.
struct ThemeAccent: Equatable {
    let light: UInt32
    let dark: UInt32

    static let own = ThemeAccent(light: 0x4f46e5, dark: 0x818cf8)

    init(light: UInt32, dark: UInt32) {
        self.light = light
        self.dark = dark
    }

    init(_ remote: RemoteAccent?) {
        if let remote, let light = RemoteAccent.rgb(remote.light), let dark = RemoteAccent.rgb(remote.dark) {
            self.init(light: light, dark: dark)
        } else {
            self = .own
        }
    }

    var color: Color { Self.color(light, dark) }
    /// Text on the accent: white or near-black, whichever reads better (the desktop's `legibleOn`).
    var onColor: Color { Self.color(Self.legibleOn(light), Self.legibleOn(dark)) }

    private static func color(_ light: UInt32, _ dark: UInt32) -> Color {
        func ui(_ hex: UInt32) -> UIColor {
            UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
                    blue: CGFloat(hex & 0xff) / 255, alpha: 1)
        }
        return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? ui(dark) : ui(light) })
    }

    static func luminance(_ hex: UInt32) -> Double {
        func linear(_ c: UInt32) -> Double {
            let v = Double(c) / 255
            return v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear((hex >> 16) & 0xff) + 0.7152 * linear((hex >> 8) & 0xff) + 0.0722 * linear(hex & 0xff)
    }

    static func contrast(_ a: UInt32, _ b: UInt32) -> Double {
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    static func legibleOn(_ background: UInt32) -> UInt32 {
        contrast(background, 0xffffff) >= contrast(background, 0x111111) ? 0xffffff : 0x111111
    }
}

struct ThemeAccentKey: EnvironmentKey { static let defaultValue = ThemeAccent.own }
extension EnvironmentValues {
    var accent: ThemeAccent {
        get { self[ThemeAccentKey.self] }
        set { self[ThemeAccentKey.self] = newValue }
    }
}

struct TrailingStripKey: EnvironmentKey { static let defaultValue: CGFloat = 0 }
extension EnvironmentValues {
    var trailingStrip: CGFloat {
        get { self[TrailingStripKey.self] }
        set { self[TrailingStripKey.self] = newValue }
    }
}

/// A scroll view whose bar runs at the screen's edge, as the system's own apps draw it: on an
/// iPhone Duo's outer display that is past the trailing strip, whose buttons float over it.
/// Its content keeps clear of the strip.
struct EdgeScrollBar: ViewModifier {
    @Environment(\.trailingStrip) private var strip

    func body(content: Content) -> some View {
        content
            .contentMargins(.trailing, strip, for: .scrollContent)
            .ignoresSafeArea(.container, edges: .trailing)
    }
}

extension View {
    func edgeScrollBar() -> some View { modifier(EdgeScrollBar()) }
}

struct OptionalEdgeScrollBar: ViewModifier {
    let on: Bool
    func body(content: Content) -> some View {
        if on { content.edgeScrollBar() } else { content }
    }
}

enum Haptics {
    static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    static func select() { UISelectionFeedbackGenerator().selectionChanged() }
    static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    static func warning() { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
}
