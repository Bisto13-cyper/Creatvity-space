/**
 * PDF import (pdf.js, lazy chunk).
 *
 * This module is only ever loaded via dynamic import() from the import
 * dialog, so pdf.js (~1 MB+) never weighs down the main bundle. It renders
 * each page to a JPEG blob (white background) and extracts the text layer
 * when the PDF has one. Nothing here executes PDF-embedded JavaScript:
 * pdf.js parses the document in its worker with scripting disabled, and we
 * only ask for page renders + text items.
 */
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export type PdfQuality = 'low' | 'medium' | 'high';

export interface PdfImportedPage {
  pageNumber: number;
  /** Page size in PDF points (the object's aspect comes from this). */
  width: number;
  height: number;
  /** Rendered page image (absent in text-only mode). */
  blob?: Blob;
  /** Extracted text layer, '' when the page has none (scanned image). */
  text: string;
}

export interface PdfImportResult {
  title: string;
  totalPages: number;
  pages: PdfImportedPage[];
  warnings: string[];
}

export interface PdfImportOptions {
  maxPages?: number;
  quality?: PdfQuality;
  /** Skip rendering; only extract the text layer. */
  textOnly?: boolean;
}

const QUALITY_SCALE: Record<PdfQuality, number> = { low: 1.25, medium: 2, high: 3 };
const MAX_CANVAS_SIDE = 2600;

export async function importPdfFile(
  file: File,
  options: PdfImportOptions = {},
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<PdfImportResult> {
  const maxPages = Math.max(1, Math.min(200, options.maxPages ?? 50));
  const scale = QUALITY_SCALE[options.quality ?? 'medium'];
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  const warnings: string[] = [];
  try {
    const pdf = await task.promise;
    const totalPages = pdf.numPages;
    let title = file.name.replace(/\.pdf$/i, '').trim() || 'Imported PDF';
    try {
      const meta = await pdf.getMetadata();
      const info = meta.info as { Title?: unknown } | undefined;
      if (info && typeof info.Title === 'string' && info.Title.trim()) {
        title = info.Title.trim();
      }
    } catch {
      /* metadata is optional */
    }
    const count = Math.min(totalPages, maxPages);
    if (totalPages > maxPages) {
      warnings.push(
        `This PDF has ${totalPages} pages; only the first ${maxPages} were imported (page cap).`,
      );
    }
    const pages: PdfImportedPage[] = [];
    for (let n = 1; n <= count; n += 1) {
      if (signal?.aborted) throw new DOMException('PDF import cancelled', 'AbortError');
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      let text = '';
      try {
        const content = await page.getTextContent();
        const parts: string[] = [];
        for (const item of content.items) {
          if ('str' in item) {
            parts.push(item.str);
            parts.push(item.hasEOL ? '\n' : ' ');
          }
        }
        text = parts.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      } catch {
        warnings.push(`Page ${n}: text layer could not be read.`);
      }
      let blob: Blob | undefined;
      if (!options.textOnly) {
        const renderScale = Math.min(
          scale,
          MAX_CANVAS_SIDE / Math.max(viewport.width, viewport.height),
        );
        const renderViewport = page.getViewport({ scale: renderScale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(renderViewport.width));
        canvas.height = Math.max(1, Math.round(renderViewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas is unavailable in this browser.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport: renderViewport }).promise;
        blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error(`Page ${n} could not be rendered.`))),
            'image/jpeg',
            0.87,
          );
        });
      }
      pages.push({ pageNumber: n, width: viewport.width, height: viewport.height, blob, text });
      page.cleanup();
      onProgress?.(n, count);
    }
    if (pages.every((p) => !p.text)) {
      warnings.push(
        'No text layer found (this looks like a scanned PDF) — pages were imported as images only.',
      );
    }
    return { title, totalPages, pages, warnings };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

/** Blob → data: URL (offline fallback when the asset backend is down). */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read rendered page.'));
    reader.readAsDataURL(blob);
  });
}
