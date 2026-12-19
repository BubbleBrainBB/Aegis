import SwiftUI

/// A bot's silhouette, by the desktop's name for it (src/ui/components/bots/BotAvatar.tsx):
/// a rounded box for the first four, a path in a 100 × 100 box for the others.
struct BotOutline: Shape {
    let shape: String

    /// Corner radii as shares of the width (x) and the height (y), clockwise from the top left.
    private static let corners: [String: [CGSize]] = [
        "circle": Array(repeating: CGSize(width: 0.5, height: 0.5), count: 4),
        "squircle": Array(repeating: CGSize(width: 0.34, height: 0.34), count: 4),
        "blob": [CGSize(width: 0.58, height: 0.46), CGSize(width: 0.42, height: 0.56), CGSize(width: 0.52, height: 0.44), CGSize(width: 0.48, height: 0.54)],
        "egg": [CGSize(width: 0.5, height: 0.62), CGSize(width: 0.5, height: 0.62), CGSize(width: 0.5, height: 0.38), CGSize(width: 0.5, height: 0.38)],
    ]
    private static let paths: [String: String] = [
        "diamond": "M39 6 Q50 -3 61 6 L94 39 Q103 50 94 61 L61 94 Q50 103 39 94 L6 61 Q-3 50 6 39Z",
        "ghost": "M8 47 C8 -10 92 -10 92 47 L92 89 Q92 101 82 95 L71 86 Q68 83 65 86 L56 95 Q50 100 44 95 L35 86 Q32 83 29 86 L18 95 Q8 101 8 89Z",
        "petal": "M29 17 C32 -4 68 -4 71 17 C93 10 108 38 92 52 C107 70 89 96 70 86 C61 105 34 104 29 86 C6 94 -6 66 9 52 C-8 35 9 9 29 17Z",
        "cat": "M5 51 Q5 27 9 9 Q10 3 16 6 L35 20 Q49 16 65 20 L84 6 Q90 3 91 9 Q95 27 95 51 C99 80 80 94 50 94 C20 94 1 80 5 51Z",
    ]
    /// Where the eyes start, as a share of the height: centred on the rounded boxes, set per path.
    static func eyeTop(_ shape: String) -> CGFloat {
        switch shape {
        case "ghost": 0.335
        case "petal": 0.375
        case "cat": 0.415
        default: 0.365
        }
    }

    func path(in rect: CGRect) -> Path {
        if let data = Self.paths[shape] { return Self.svg(data, in: rect) }
        return Self.rounded(Self.corners[shape] ?? Self.corners["circle"]!, in: rect)
    }

    /// A box with an elliptical corner each, like CSS `border-radius: a b c d / e f g h`.
    private static func rounded(_ corners: [CGSize], in rect: CGRect) -> Path {
        let radii = corners.map { CGSize(width: $0.width * rect.width, height: $0.height * rect.height) }
        let (tl, tr, br, bl) = (radii[0], radii[1], radii[2], radii[3])
        // A quarter ellipse as one cubic.
        let k: CGFloat = 0.5523
        var path = Path()
        path.move(to: CGPoint(x: rect.minX + tl.width, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX - tr.width, y: rect.minY))
        path.addCurve(to: CGPoint(x: rect.maxX, y: rect.minY + tr.height),
                      control1: CGPoint(x: rect.maxX - tr.width * (1 - k), y: rect.minY),
                      control2: CGPoint(x: rect.maxX, y: rect.minY + tr.height * (1 - k)))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - br.height))
        path.addCurve(to: CGPoint(x: rect.maxX - br.width, y: rect.maxY),
                      control1: CGPoint(x: rect.maxX, y: rect.maxY - br.height * (1 - k)),
                      control2: CGPoint(x: rect.maxX - br.width * (1 - k), y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX + bl.width, y: rect.maxY))
        path.addCurve(to: CGPoint(x: rect.minX, y: rect.maxY - bl.height),
                      control1: CGPoint(x: rect.minX + bl.width * (1 - k), y: rect.maxY),
                      control2: CGPoint(x: rect.minX, y: rect.maxY - bl.height * (1 - k)))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + tl.height))
        path.addCurve(to: CGPoint(x: rect.minX + tl.width, y: rect.minY),
                      control1: CGPoint(x: rect.minX, y: rect.minY + tl.height * (1 - k)),
                      control2: CGPoint(x: rect.minX + tl.width * (1 - k), y: rect.minY))
        path.closeSubpath()
        return path
    }

    /// The desktop's path data: absolute M, L, Q, C and Z in a 100 × 100 box.
    private static func svg(_ data: String, in rect: CGRect) -> Path {
        var path = Path()
        var command: Character = "M"
        var numbers: [CGFloat] = []
        func point(_ i: Int) -> CGPoint {
            CGPoint(x: rect.minX + numbers[i] / 100 * rect.width, y: rect.minY + numbers[i + 1] / 100 * rect.height)
        }
        func flush() {
            switch command {
            case "M" where numbers.count >= 2: path.move(to: point(0))
            case "L" where numbers.count >= 2: path.addLine(to: point(0))
            case "Q" where numbers.count >= 4: path.addQuadCurve(to: point(2), control: point(0))
            case "C" where numbers.count >= 6: path.addCurve(to: point(4), control1: point(0), control2: point(2))
            default: break
            }
            numbers = []
        }
        var token = ""
        func take() {
            if let value = Double(token) { numbers.append(CGFloat(value)) }
            token = ""
        }
        for character in data {
            if character.isLetter {
                take()
                flush()
                if character == "Z" { path.closeSubpath() } else { command = character }
            } else if character == " " || character == "," {
                take()
            } else if character == "-" && !token.isEmpty {
                take()
                token = "-"
            } else {
                token.append(character)
            }
        }
        take()
        flush()
        return path
    }
}

/// A bot's face: one solid shape in one color with two eyes, like the desktop's.
/// Its head leans every three seconds while work of its runs, and an amber dot
/// hangs at its lower right while something waits on the person.
struct BotFace: View {
    let shape: String
    let color: String
    var size: CGFloat = 28
    var working = false
    var waiting = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        head
            .overlay(alignment: .bottomTrailing) {
                if waiting {
                    Circle().fill(Color.warn)
                        .frame(width: size * 0.32, height: size * 0.32)
                        .overlay { Circle().stroke(Color.page, lineWidth: 2) }
                        .offset(x: 2, y: 2)
                } else if working && reduceMotion {
                    // The still ring that stands for the lean when motion is reduced.
                    Circle().stroke(Color.text2, lineWidth: 2.5)
                        .background(Circle().fill(Color.page))
                        .frame(width: size * 0.32, height: size * 0.32)
                        .offset(x: 2, y: 2)
                }
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder private var head: some View {
        if working && !reduceMotion {
            // Still for most of three seconds, then a lean and back, as on the desktop.
            TimelineView(.animation) { context in
                face.rotationEffect(.degrees(Self.lean(at: context.date.timeIntervalSinceReferenceDate)))
            }
        } else {
            face
        }
    }

    private var face: some View {
        ZStack(alignment: .top) {
            BotOutline(shape: shape).fill(Color.bot(color))
            HStack(spacing: size * 0.14) {
                Capsule().fill(Color.botEyes(color)).frame(width: size * 0.15, height: size * 0.27)
                Capsule().fill(Color.botEyes(color)).frame(width: size * 0.15, height: size * 0.27)
            }
            .padding(.top, size * BotOutline.eyeTop(shape))
        }
        .frame(width: size, height: size)
    }

    /// The desktop's 3 s cycle: upright for 1.8 s, over to 20°, held, and back.
    static func lean(at time: TimeInterval) -> Double {
        let t = time.truncatingRemainder(dividingBy: 3)
        func ease(_ x: Double) -> Double { x * x * (3 - 2 * x) }
        switch t {
        case ..<1.8: return 0
        case ..<2.1: return 20 * ease((t - 1.8) / 0.3)
        case ..<2.5: return 20
        default: return 20 * (1 - ease((t - 2.5) / 0.5))
        }
    }
}
