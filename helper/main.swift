// everyphoto-vision: long-running helper that analyses photos with Apple's Vision framework.
//
// Protocol: one JSON object per line on stdin, one JSON object per line on stdout.
//   in:  {"id": 1, "path": "/abs/photo.jpg", "thumb": "/abs/thumbs/1.jpg", "faceDir": "/abs/faces"}
//   out: {"id": 1, "ok": true, "width":…, "height":…, "takenAt": "2024-05-01T10:20:30",
//         "lat": 40.7, "lon": -74.0, "colors": {"blue": 0.41, "white": 0.2, …},
//         "labels": [{"name": "beach", "confidence": 0.93}], "text": ["line", …],
//         "faces": [{"index": 0, "bbox": [x, y, w, h], "quality": 0.6, "crop": "<base64 112x112 RGB>"}]}
//
//         "print": "<base64 float32 feature print>",
//
// A job with "video": true is a video: the frame one second in is written to "thumb" and, larger, to
// "preview", and only width, height, takenAt, lat and lon are returned.
//
// A job with "metaOnly": true returns only width, height, lat and lon. A job with
// "colorOnly": true returns only colors, and one with "printOnly": true only print; for
// both, the path may be an existing thumbnail.
//
// A job with "facesOnly": true writes the face crops again for the faces it is given, as
// "faces": [{"index": 0, "bbox": [x, y, w, h]}], and returns "recropped": [0, …], the ones it wrote.
//
// The crop written to "faceDir" is for showing: the aligned face with facePad pixels more on
// every side. An analysis that wrote those says "wideFaces": true.
//
// Source photos are only ever opened for reading. The only files written are the
// thumbnail, the preview of a video and face crops, at the paths the caller supplies.

import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

let workingMaxPixel = 2560
let thumbMaxPixel = 320
// JPEG quality of thumbnails and of the stills of videos. Keep in sync with THUMB_QUALITY and
// STILL_QUALITY in src/lib/server/derived.ts.
let thumbQuality = 0.5
let stillQuality = 0.6
let faceSize = 112
// Extra pixels on each side of a face crop that is written to disk, which the model's own input
// is too tight to look at.
let facePad = 28
let minFacePixels: CGFloat = 48

// ArcFace alignment template (112x112, y-down).
let arcfaceTemplate: [CGPoint] = [
    CGPoint(x: 38.2946, y: 51.6963),
    CGPoint(x: 73.5318, y: 51.5014),
    CGPoint(x: 56.0252, y: 71.7366),
    CGPoint(x: 41.5493, y: 92.3655),
    CGPoint(x: 70.7299, y: 92.2041),
]

struct Failure: Error { let message: String }

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
}

func writeJPEG(_ image: CGImage, to path: String, quality: Double) {
    let url = URL(fileURLWithPath: path) as CFURL
    guard let dest = CGImageDestinationCreateWithURL(url, UTType.jpeg.identifier as CFString, 1, nil) else { return }
    CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    CGImageDestinationFinalize(dest)
}

func scaled(_ image: CGImage, maxPixel: Int) -> CGImage? {
    let w = image.width, h = image.height
    let scale = min(1.0, Double(maxPixel) / Double(max(w, h)))
    let tw = max(1, Int(Double(w) * scale)), th = max(1, Int(Double(h) * scale))
    guard let ctx = CGContext(data: nil, width: tw, height: th, bitsPerComponent: 8, bytesPerRow: 0,
                              space: CGColorSpace(name: CGColorSpace.sRGB)!,
                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: tw, height: th))
    return ctx.makeImage()
}

func centroid(_ pts: [CGPoint]) -> CGPoint {
    let n = CGFloat(max(pts.count, 1))
    return CGPoint(x: pts.reduce(0) { $0 + $1.x } / n, y: pts.reduce(0) { $0 + $1.y } / n)
}

/// Five ArcFace landmarks (image-left eye, image-right eye, nose tip, mouth left, mouth right)
/// in image pixel coordinates with a bottom-left origin.
func fivePoints(_ face: VNFaceObservation, imageSize: CGSize) -> [CGPoint]? {
    guard let lm = face.landmarks,
          let eyeA = lm.leftEye?.pointsInImage(imageSize: imageSize), !eyeA.isEmpty,
          let eyeB = lm.rightEye?.pointsInImage(imageSize: imageSize), !eyeB.isEmpty,
          let lips = lm.outerLips?.pointsInImage(imageSize: imageSize), lips.count >= 2,
          let nose = lm.nose?.pointsInImage(imageSize: imageSize), !nose.isEmpty
    else { return nil }

    var e1 = centroid(eyeA), e2 = centroid(eyeB)
    if e1.x > e2.x { swap(&e1, &e2) }
    let axis = CGPoint(x: e2.x - e1.x, y: e2.y - e1.y)
    let len = max(hypot(axis.x, axis.y), 1e-6)
    let ux = axis.x / len, uy = axis.y / len
    func along(_ p: CGPoint) -> CGFloat { (p.x - e1.x) * ux + (p.y - e1.y) * uy }

    let mouthL = lips.min { along($0) < along($1) }!
    let mouthR = lips.max { along($0) < along($1) }!

    // Nose tip: Vision outlines the nose; the tip sits between the outline's centroid and
    // the end of the crest that is farthest from the eyes.
    let eyeMid = CGPoint(x: (e1.x + e2.x) / 2, y: (e1.y + e2.y) / 2)
    var tip = centroid(nose)
    if let crest = lm.noseCrest?.pointsInImage(imageSize: imageSize), !crest.isEmpty {
        let far = crest.max { hypot($0.x - eyeMid.x, $0.y - eyeMid.y) < hypot($1.x - eyeMid.x, $1.y - eyeMid.y) }!
        tip = CGPoint(x: (tip.x + far.x) / 2, y: (tip.y + far.y) / 2)
    }
    return [e1, e2, tip, mouthL, mouthR]
}

/// Least-squares similarity transform (rotation + uniform scale + translation) src -> dst.
func similarity(from src: [CGPoint], to dst: [CGPoint]) -> CGAffineTransform {
    let cs = centroid(src), cd = centroid(dst)
    var a: CGFloat = 0, b: CGFloat = 0, denom: CGFloat = 0
    for (s, d) in zip(src, dst) {
        let sx = s.x - cs.x, sy = s.y - cs.y
        let dx = d.x - cd.x, dy = d.y - cd.y
        a += sx * dx + sy * dy
        b += sx * dy - sy * dx
        denom += sx * sx + sy * sy
    }
    denom = max(denom, 1e-9)
    a /= denom; b /= denom
    // x' = a*x - b*y + tx ; y' = b*x + a*y + ty
    let tx = cd.x - (a * cs.x - b * cs.y)
    let ty = cd.y - (b * cs.x + a * cs.y)
    return CGAffineTransform(a: a, b: b, c: -b, d: a, tx: tx, ty: ty)
}

/// The face aligned to the ArcFace template, with `pad` pixels more of the photo on every side.
func alignedContext(_ image: CGImage, points: [CGPoint], pad: Int) -> CGContext? {
    let n = faceSize + 2 * pad
    // Template flipped to y-up to match Vision / CoreGraphics coordinates.
    let dst = arcfaceTemplate.map { CGPoint(x: $0.x + CGFloat(pad), y: CGFloat(faceSize + pad) - $0.y) }
    let t = similarity(from: points, to: dst)
    guard let ctx = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4,
                              space: CGColorSpace(name: CGColorSpace.sRGB)!,
                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    ctx.interpolationQuality = .high
    ctx.concatenate(t)
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    return ctx
}

/// The crop of a face that is kept on disk to show it.
func writeFaceCrop(_ image: CGImage, points: [CGPoint], to path: String) -> Bool {
    guard let crop = alignedContext(image, points: points, pad: facePad)?.makeImage() else { return false }
    writeJPEG(crop, to: path, quality: 0.85)
    return true
}

/// Aligned 112x112 crop, the input of the face model, as RGB bytes.
func alignedCrop(_ image: CGImage, points: [CGPoint]) -> Data? {
    let n = faceSize
    guard let ctx = alignedContext(image, points: points, pad: 0), let raw = ctx.data else { return nil }
    let rgba = raw.bindMemory(to: UInt8.self, capacity: n * n * 4)
    var rgb = Data(count: n * n * 3)
    rgb.withUnsafeMutableBytes { (p: UnsafeMutableRawBufferPointer) in
        let o = p.bindMemory(to: UInt8.self)
        for i in 0..<(n * n) {
            o[i * 3] = rgba[i * 4]
            o[i * 3 + 1] = rgba[i * 4 + 1]
            o[i * 3 + 2] = rgba[i * 4 + 2]
        }
    }
    return rgb
}

func exifDate(_ props: [CFString: Any]) -> String? {
    let exif = props[kCGImagePropertyExifDictionary] as? [CFString: Any]
    let tiff = props[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
    let raw = (exif?[kCGImagePropertyExifDateTimeOriginal] as? String)
        ?? (exif?[kCGImagePropertyExifDateTimeDigitized] as? String)
        ?? (tiff?[kCGImagePropertyTIFFDateTime] as? String)
    // "2024:05:01 10:20:30" -> "2024-05-01T10:20:30"
    guard let s = raw, s.count >= 19 else { return nil }
    let c = Array(s.prefix(19))
    guard c[4] == ":", c[7] == ":", c[10] == " " else { return nil }
    let out = "\(String(c[0..<4]))-\(String(c[5..<7]))-\(String(c[8..<10]))T\(String(c[11..<19]))"
    return out.hasPrefix("0000") ? nil : out
}

/// GPS position from EXIF as signed decimal degrees.
func gpsPosition(_ props: [CFString: Any]) -> (Double, Double)? {
    guard let gps = props[kCGImagePropertyGPSDictionary] as? [CFString: Any],
          var lat = gps[kCGImagePropertyGPSLatitude] as? Double,
          var lon = gps[kCGImagePropertyGPSLongitude] as? Double else { return nil }
    if (gps[kCGImagePropertyGPSLatitudeRef] as? String)?.uppercased() == "S" { lat = -abs(lat) }
    if (gps[kCGImagePropertyGPSLongitudeRef] as? String)?.uppercased() == "W" { lon = -abs(lon) }
    guard abs(lat) <= 90, abs(lon) <= 180, !(lat == 0 && lon == 0) else { return nil }
    return (lat, lon)
}

/// Named colour of an sRGB pixel, classified in OKLCH so the buckets follow perceived hue.
func colorName(r: UInt8, g: UInt8, b: UInt8) -> String {
    func lin(_ v: UInt8) -> Double {
        let c = Double(v) / 255
        return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }
    let lr = lin(r), lg = lin(g), lb = lin(b)
    let l = cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
    let m = cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
    let s = cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
    let L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
    let A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    let B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    let C = hypot(A, B)
    var h = atan2(B, A) * 180 / .pi
    if h < 0 { h += 360 }

    if L < 0.22 { return "black" }
    if C < 0.035 { return L > 0.9 ? "white" : L < 0.35 ? "black" : "grey" }
    let warm = h >= 20 && h < 100
    if L > 0.85 && C < (warm ? 0.07 : 0.06) { return "white" }
    // Muted or dark warm tones (wood, sand, skin) read as brown rather than orange or red.
    if warm && L < 0.75 && C < 0.1 { return "brown" }
    let dull = L < 0.45 || (L < 0.6 && C < 0.12)
    switch h {
    case 10..<45: return L > 0.78 ? (h < 35 ? "pink" : "orange") : "red"
    case 45..<80: return dull ? "brown" : "orange"
    case 80..<100: return dull ? "brown" : "yellow"
    case 100..<115: return L < 0.6 ? "green" : "yellow"
    case 115..<170: return "green"
    case 170..<220: return "teal"
    case 220..<285: return "blue"
    case 285..<335: return "purple"
    default: return L >= 0.55 ? "pink" : "red"
    }
}

/// Share of the image covered by each named colour, sampled on a small grid.
func colorShares(_ image: CGImage) -> [String: Double] {
    let n = 64
    guard let ctx = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4,
                              space: CGColorSpace(name: CGColorSpace.sRGB)!,
                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return [:] }
    ctx.interpolationQuality = .medium
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: n, height: n))
    guard let raw = ctx.data else { return [:] }
    let px = raw.bindMemory(to: UInt8.self, capacity: n * n * 4)
    var counts: [String: Int] = [:]
    for i in 0..<(n * n) {
        counts[colorName(r: px[i * 4], g: px[i * 4 + 1], b: px[i * 4 + 2]), default: 0] += 1
    }
    var shares: [String: Double] = [:]
    for (name, count) in counts where count * 50 >= n * n {
        shares[name] = (Double(count) / Double(n * n) * 1000).rounded() / 1000
    }
    return shares
}

/// Vision's feature print of an image, for comparing how alike two photos look: unit length,
/// as base64 little-endian float32. Always taken from a thumbnail-sized image, so a print made
/// during analysis and one backfilled from the stored thumbnail are comparable.
func featurePrint(_ image: CGImage) -> String? {
    let request = VNGenerateImageFeaturePrintRequest()
    // Pinned, so prints stay comparable if a later macOS changes the default revision.
    if #available(macOS 14.0, *) { request.revision = VNGenerateImageFeaturePrintRequestRevision2 }
    request.imageCropAndScaleOption = .scaleFill
    guard (try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])) != nil,
          let obs = request.results?.first, obs.elementType == .float else { return nil }
    var v = obs.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    let norm = v.reduce(0) { $0 + $1 * $1 }.squareRoot()
    guard norm > 0 else { return nil }
    for i in v.indices { v[i] /= norm }
    return v.withUnsafeBufferPointer { Data(buffer: $0) }.base64EncodedString()
}

/// Run an async operation from the synchronous job loop and wait for it.
final class ResultBox<T> { var result: Result<T, Error>? }

func blocking<T>(_ operation: @escaping () async throws -> T) throws -> T {
    let box = ResultBox<T>()
    let done = DispatchSemaphore(value: 0)
    Task.detached {
        do { box.result = .success(try await operation()) } catch { box.result = .failure(error) }
        done.signal()
    }
    done.wait()
    return try box.result!.get()
}

/// A frame of a video as its thumbnail and preview, with the size, date and position from
/// its metadata. Nothing is analysed.
func analyseVideo(path: String, job: [String: Any]) async throws -> [String: Any] {
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: workingMaxPixel, height: workingMaxPixel)
    // One second in, as the first frame is often black or blurred. Exactly there: left to pick a
    // keyframe nearby, the generator can go back to the first frame. A shorter video gives its first.
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = .zero
    var frame = try? await generator.image(at: CMTime(seconds: 1, preferredTimescale: 600)).image
    if frame == nil { frame = try? await generator.image(at: .zero).image }
    guard let image = frame else { throw Failure(message: "cannot read a frame from the video") }
    if let thumbPath = job["thumb"] as? String, let thumb = scaled(image, maxPixel: thumbMaxPixel) {
        writeJPEG(thumb, to: thumbPath, quality: thumbQuality)
    }
    if let previewPath = job["preview"] as? String { writeJPEG(image, to: previewPath, quality: stillQuality) }

    // The frame may have been scaled down; the track has the real size, before rotation.
    var width = image.width, height = image.height
    if let track = try? await asset.loadTracks(withMediaType: .video).first,
       let (natural, transform) = try? await track.load(.naturalSize, .preferredTransform) {
        let size = natural.applying(transform)
        if size.width != 0, size.height != 0 {
            width = Int(abs(size.width).rounded()); height = Int(abs(size.height).rounded())
        }
    }
    var out: [String: Any] = ["ok": true, "width": width, "height": height]

    let metadata = ((try? await asset.load(.metadata)) ?? []) + ((try? await asset.load(.commonMetadata)) ?? [])
    func first(_ ids: [AVMetadataIdentifier]) -> AVMetadataItem? {
        for id in ids {
            if let item = AVMetadataItem.metadataItems(from: metadata, filteredByIdentifier: id).first { return item }
        }
        return nil
    }
    // Cameras write the local time with its offset, "2024-05-01T10:20:30+0200": keep the wall
    // clock. Otherwise there is only a UTC timestamp, shown in this Mac's time zone.
    var created = first([.quickTimeMetadataCreationDate, .commonIdentifierCreationDate])
    if created == nil { created = (try? await asset.load(.creationDate)) ?? nil }
    if let item = created {
        if let s = (try? await item.load(.stringValue)) ?? nil,
           s.range(of: #"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]"#, options: .regularExpression) != nil {
            out["takenAt"] = String(s.prefix(19))
        } else if let date = (try? await item.load(.dateValue)) ?? nil, date.timeIntervalSince1970 > 0 {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
            out["takenAt"] = f.string(from: date)
        }
    }
    // ISO 6709: "+40.7128-074.0060+010.000/".
    if let item = first([.quickTimeMetadataLocationISO6709, .quickTimeUserDataLocationISO6709, .commonIdentifierLocation]),
       let s = (try? await item.load(.stringValue)) ?? nil,
       let m = try? NSRegularExpression(pattern: #"^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)"#)
           .firstMatch(in: s, range: NSRange(s.startIndex..., in: s)),
       let lat = Double(s[Range(m.range(at: 1), in: s)!]), let lon = Double(s[Range(m.range(at: 2), in: s)!]),
       abs(lat) <= 90, abs(lon) <= 180, !(lat == 0 && lon == 0) {
        out["lat"] = lat; out["lon"] = lon
    }
    return out
}

func analyse(_ job: [String: Any]) throws -> [String: Any] {
    guard let path = job["path"] as? String else { throw Failure(message: "missing path") }
    if job["video"] as? Bool == true { return try blocking { try await analyseVideo(path: path, job: job) } }
    let url = URL(fileURLWithPath: path) as CFURL
    guard let src = CGImageSourceCreateWithURL(url, [kCGImageSourceShouldCache: false] as CFDictionary) else {
        throw Failure(message: "cannot open image")
    }
    let props = (CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any]) ?? [:]
    var width = (props[kCGImagePropertyPixelWidth] as? Int) ?? 0
    var height = (props[kCGImagePropertyPixelHeight] as? Int) ?? 0
    if let o = props[kCGImagePropertyOrientation] as? Int, o >= 5 { swap(&width, &height) }

    // Metadata-only jobs skip decoding and Vision entirely.
    if job["metaOnly"] as? Bool == true {
        var meta: [String: Any] = ["ok": true, "width": width, "height": height]
        if let (lat, lon) = gpsPosition(props) { meta["lat"] = lat; meta["lon"] = lon }
        return meta
    }

    if job["colorOnly"] as? Bool == true {
        let small: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 256,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(src, 0, small as CFDictionary) else {
            throw Failure(message: "cannot decode image")
        }
        return ["ok": true, "colors": colorShares(image)]
    }

    if job["printOnly"] as? Bool == true {
        let small: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: thumbMaxPixel,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(src, 0, small as CFDictionary) else {
            throw Failure(message: "cannot decode image")
        }
        guard let print = featurePrint(image) else { throw Failure(message: "no feature print") }
        return ["ok": true, "print": print]
    }

    let opts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: workingMaxPixel,
        kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else {
        throw Failure(message: "cannot decode image")
    }

    // The crops of faces found before, from the same pixels the analysis saw: Vision is given
    // each face's box and asked for its landmarks again.
    if job["facesOnly"] as? Bool == true {
        guard let dir = job["faceDir"] as? String else { throw Failure(message: "missing faceDir") }
        let size = CGSize(width: image.width, height: image.height)
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        var recropped: [Int] = []
        for face in (job["faces"] as? [[String: Any]]) ?? [] {
            guard let index = face["index"] as? Int,
                  let b = (face["bbox"] as? [NSNumber])?.map({ CGFloat(truncating: $0) }), b.count == 4 else { continue }
            let request = VNDetectFaceLandmarksRequest()
            request.inputFaceObservations = [
                VNFaceObservation(boundingBox: CGRect(x: b[0], y: 1 - b[1] - b[3], width: b[2], height: b[3]))
            ]
            guard (try? handler.perform([request])) != nil, let found = request.results?.first,
                  let pts = fivePoints(found, imageSize: size),
                  writeFaceCrop(image, points: pts, to: "\(dir)/\(job["id"] ?? 0)_\(index).jpg") else { continue }
            recropped.append(index)
        }
        return ["ok": true, "recropped": recropped]
    }

    let thumb = scaled(image, maxPixel: thumbMaxPixel)
    if let thumbPath = job["thumb"] as? String, let thumb = thumb {
        writeJPEG(thumb, to: thumbPath, quality: thumbQuality)
    }

    let classify = VNClassifyImageRequest()
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate
    text.usesLanguageCorrection = true
    let landmarks = VNDetectFaceLandmarksRequest()
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    try handler.perform([classify, text, landmarks])

    var labels: [[String: Any]] = []
    for obs in classify.results ?? [] where obs.confidence >= 0.1 {
        labels.append(["name": obs.identifier, "confidence": Double(obs.confidence)])
    }

    var lines: [String] = []
    for obs in text.results ?? [] {
        if let top = obs.topCandidates(1).first, top.confidence >= 0.4 {
            lines.append(top.string)
        }
    }

    var faces: [[String: Any]] = []
    let found = landmarks.results ?? []
    if !found.isEmpty {
        let quality = VNDetectFaceCaptureQualityRequest()
        quality.inputFaceObservations = found
        try? handler.perform([quality])
        let scored = quality.results ?? found
        let size = CGSize(width: image.width, height: image.height)
        let faceDir = job["faceDir"] as? String
        let id = job["id"] ?? 0
        for (i, face) in found.enumerated() {
            let bb = face.boundingBox
            let pw = bb.width * size.width, ph = bb.height * size.height
            guard min(pw, ph) >= minFacePixels, let pts = fivePoints(face, imageSize: size),
                  let rgb = alignedCrop(image, points: pts) else { continue }
            let q = scored.first { $0.uuid == face.uuid }?.faceCaptureQuality ?? face.faceCaptureQuality
            if let dir = faceDir { _ = writeFaceCrop(image, points: pts, to: "\(dir)/\(id)_\(i).jpg") }
            faces.append([
                "index": i,
                // Normalised, top-left origin.
                "bbox": [Double(bb.minX), Double(1 - bb.maxY), Double(bb.width), Double(bb.height)],
                "quality": Double(q ?? 0),
                "confidence": Double(face.confidence),
                "crop": rgb.base64EncodedString(),
            ])
        }
    }

    var out: [String: Any] = ["ok": true, "width": width, "height": height,
                              "labels": labels, "text": lines, "faces": faces, "wideFaces": true,
                              "colors": colorShares(image)]
    if let thumb = thumb, let print = featurePrint(thumb) { out["print"] = print }
    if let d = exifDate(props) { out["takenAt"] = d }
    if let (lat, lon) = gpsPosition(props) { out["lat"] = lat; out["lon"] = lon }
    return out
}

if CommandLine.arguments.contains("--labels") {
    let known = (try? VNClassifyImageRequest().supportedIdentifiers()) ?? []
    for name in known.sorted() { print(name) }
    exit(0)
}

while let line = readLine(strippingNewline: true) {
    guard !line.isEmpty else { continue }
    guard let data = line.data(using: .utf8),
          let job = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        emit(["ok": false, "error": "bad request"])
        continue
    }
    let id = job["id"] ?? NSNull()
    autoreleasepool {
        do {
            var result = try analyse(job)
            result["id"] = id
            emit(result)
        } catch let f as Failure {
            emit(["id": id, "ok": false, "error": f.message])
        } catch {
            emit(["id": id, "ok": false, "error": error.localizedDescription])
        }
    }
}
