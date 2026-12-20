import Foundation
import Vision
import ImageIO

struct OcrResponse: Codable {
    let ok: Bool
    let lines: [String]?
    let error: String?
}

func emit(_ response: OcrResponse) {
    let encoder = JSONEncoder()
    if let data = try? encoder.encode(response),
       let json = String(data: data, encoding: .utf8) {
        print(json)
        fflush(stdout)
    } else {
        print("{\"ok\":false,\"error\":\"json_encode_failed\"}")
        fflush(stdout)
    }
}

func recognizeText(atPath imagePath: String) -> OcrResponse {
    let url = URL(fileURLWithPath: imagePath)
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        return OcrResponse(ok: false, lines: nil, error: "image_load_failed")
    }

    var lines: [String] = []
    var reqError: String? = nil

    let request = VNRecognizeTextRequest { req, err in
        if let err = err {
            reqError = err.localizedDescription
            return
        }
        guard let observations = req.results as? [VNRecognizedTextObservation] else {
            return
        }
        for obs in observations {
            if let candidate = obs.topCandidates(1).first {
                let text = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty {
                    lines.append(text)
                }
            }
        }
    }

    request.recognitionLevel = .accurate
    request.minimumTextHeight = 0.014
    request.recognitionLanguages = ["de-DE", "en-US"]
    request.usesLanguageCorrection = false

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    do {
        try handler.perform([request])
    } catch {
        return OcrResponse(ok: false, lines: nil, error: error.localizedDescription)
    }

    if let reqError = reqError {
        return OcrResponse(ok: false, lines: nil, error: reqError)
    }

    return OcrResponse(ok: true, lines: lines, error: nil)
}

let args = CommandLine.arguments
if args.count >= 2 {
    emit(recognizeText(atPath: args[1]))
} else {
    while let rawLine = readLine(strippingNewline: true) {
        let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { continue }
        if trimmed == "__EXIT__" { break }
        emit(recognizeText(atPath: trimmed))
    }
}
