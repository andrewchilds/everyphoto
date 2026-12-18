// Draws the app icon into an .iconset folder, for iconutil to make AppIcon.icns from: a green tile
// with three photos thrown in a pile, two landscape and one portrait. Run by scripts/build-app.sh.
// The same mark is the logo in src/routes/+layout.svelte and src/lib/assets/favicon.svg, so keep
// the photos here in sync with those.

import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

func color(_ hex: Int) -> NSColor {
    NSColor(
        srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
        blue: CGFloat(hex & 0xff) / 255, alpha: 1)
}

// A photo in the logo's own 24 by 24 units, y down: its center, size, turn in degrees clockwise,
// and the color of the picture inside the white border.
struct Photo {
    let cx, cy, w, h, turn: CGFloat
    let picture: Int
}

let photos = [
    Photo(cx: 10.4, cy: 8.6, w: 14, h: 10.5, turn: -13, picture: 0x7FB3A0),
    Photo(cx: 15.2, cy: 12.2, w: 10.5, h: 14, turn: 12, picture: 0xA9D0C2),
    Photo(cx: 10.6, cy: 15.6, w: 14, h: 10.5, turn: -4, picture: 0x2F8F74),
]
let border: CGFloat = 1.1

func png(_ pixels: Int) -> Data {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(pixels)
    // Apple's icon grid: the tile takes 824 of 1024 points, with the rest left clear around it.
    let tile = NSRect(x: s * 100 / 1024, y: s * 100 / 1024, width: s * 824 / 1024, height: s * 824 / 1024)
    let path = NSBezierPath(roundedRect: tile, xRadius: s * 185 / 1024, yRadius: s * 185 / 1024)
    NSGradient(starting: color(0x2A8A71), ending: color(0x14503F))!.draw(in: path, angle: -90)

    // The logo's units, y down, with the pile filling the same share of the tile as in the sidebar.
    let k = tile.width * 26 / 32 / 24
    let units = NSAffineTransform()
    units.translateX(by: tile.midX - 12 * k, yBy: tile.midY + 12 * k)
    units.scaleX(by: k, yBy: -k)
    units.concat()

    for photo in photos {
        NSGraphicsContext.saveGraphicsState()
        let place = NSAffineTransform()
        place.translateX(by: photo.cx, yBy: photo.cy)
        place.rotate(byDegrees: photo.turn)
        place.concat()

        let print = NSRect(x: -photo.w / 2, y: -photo.h / 2, width: photo.w, height: photo.h)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor(srgbRed: 0.03, green: 0.12, blue: 0.09, alpha: 0.45)
        shadow.shadowOffset = NSSize(width: 0, height: -s * 0.008)
        shadow.shadowBlurRadius = s * 0.022
        shadow.set()
        NSColor.white.setFill()
        NSBezierPath(roundedRect: print, xRadius: 0.9, yRadius: 0.9).fill()
        NSGraphicsContext.restoreGraphicsState()

        color(photo.picture).setFill()
        NSBezierPath(roundedRect: print.insetBy(dx: border, dy: border), xRadius: 0.3, yRadius: 0.3).fill()
        NSGraphicsContext.restoreGraphicsState()
    }
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

for points in [16, 32, 128, 256, 512] {
    try png(points).write(to: out.appendingPathComponent("icon_\(points)x\(points).png"))
    try png(points * 2).write(to: out.appendingPathComponent("icon_\(points)x\(points)@2x.png"))
}
