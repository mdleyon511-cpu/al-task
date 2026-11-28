// Production OCR engine (tesseract.js, runs in the Node.js server process, no third-party API: the screenshot never leaves the server).
// tesseract.js is an OPTIONAL dependency: it is loaded dynamically, so the app builds and runs without it. If it is not installed,
// recognize() throws and the pipeline reports OCR as "unavailable" (screenshots then go to manual review, nothing is invented).
import type { OcrEngine, OcrResult } from "./ocr.ts";

type Worker = { recognize(img: Uint8Array): Promise<{ data: { text: string; confidence: number } }>; terminate(): Promise<unknown> };

export const tesseractEngine: OcrEngine = {
  async recognize(bytes: Uint8Array): Promise<OcrResult> {
    const moduleName = "tesseract.js";
    const mod = (await import(/* webpackIgnore: true */ moduleName)) as { createWorker: (lang: string) => Promise<Worker> };
    const worker = await mod.createWorker("eng");
    try {
      const { data } = await worker.recognize(bytes);
      return { text: data.text, confidence: data.confidence };
    } finally {
      await worker.terminate();
    }
  },
};
