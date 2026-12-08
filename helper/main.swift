// photomap-vision: long-running helper that analyses photos with Apple's Vision framework.
//
// Protocol: one JSON object per line on stdin, one JSON object per line on stdout.
//   in:  {"id": 1, "path": "/abs/photo.jpg", "thumb": "/abs/thumbs/1.jpg", "faceDir": "/abs/faces"}
//   out: {"id": 1, "ok": true, "width":…, "height":…, "takenAt": "2024-05-01T10:20:30",
//         "lat": 40.7, "lon": -74.0,
//         "labels": [{"name": "beach", "confidence": 0.93}], "text": ["line", …],
//         "faces": [{"index": 0, "bbox": [x, y, w, h], "quality": 0.6, "crop": "<base64 112x112 RGB>"}]}
//
// Source photos are only ever opened for reading. The only files written are the
// thumbnail and face crops, at the paths the caller supplies.

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

let workingMaxPixel = 2560
let thumbMaxPixel = 480
let faceSize = 112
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

/// Aligned 112x112 crop: returns (RGB bytes, CGImage).
func alignedCrop(_ image: CGImage, points: [CGPoint]) -> (Data, CGImage)? {
    let n = faceSize
    // Template flipped to y-up to match Vision / CoreGraphics coordinates.
    let dst = arcfaceTemplate.map { CGPoint(x: $0.x, y: CGFloat(n) - $0.y) }
    let t = similarity(from: points, to: dst)
    guard let ctx = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4,
                              space: CGColorSpace(name: CGColorSpace.sRGB)!,
                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    ctx.interpolationQuality = .high
    ctx.concatenate(t)
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    guard let raw = ctx.data, let out = ctx.makeImage() else { return nil }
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
    return (rgb, out)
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

func analyse(_ job: [String: Any]) throws -> [String: Any] {
    guard let path = job["path"] as? String else { throw Failure(message: "missing path") }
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

    let opts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: workingMaxPixel,
        kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else {
        throw Failure(message: "cannot decode image")
    }

    if let thumbPath = job["thumb"] as? String, let thumb = scaled(image, maxPixel: thumbMaxPixel) {
        writeJPEG(thumb, to: thumbPath, quality: 0.8)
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
                  let (rgb, crop) = alignedCrop(image, points: pts) else { continue }
            let q = scored.first { $0.uuid == face.uuid }?.faceCaptureQuality ?? face.faceCaptureQuality
            if let dir = faceDir { writeJPEG(crop, to: "\(dir)/\(id)_\(i).jpg", quality: 0.85) }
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
                              "labels": labels, "text": lines, "faces": faces]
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
