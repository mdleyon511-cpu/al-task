import "server-only";
import { tesseractEngine } from "./core/ocr-tesseract";
import type { OcrEngine } from "./core/ocr";

/** OCR runs on the server only when the optional "tesseract.js" package is installed; otherwise it reports "unavailable" and screenshots go to manual review. */
export function ocrEngine(): OcrEngine | null {
  return process.env.OCR_DISABLED === "1" ? null : tesseractEngine;
}
