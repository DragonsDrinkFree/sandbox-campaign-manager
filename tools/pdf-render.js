/* ============================================================
   PDF page rendering — draws single PDF pages to a <canvas> with
   Foundry's bundled pdf.js library (served statically at
   /scripts/pdfjs/build/). Only the byte ranges of the drawn page
   are fetched, and there is no viewer chrome.
   ============================================================ */

const PDFJS_LIB    = "scripts/pdfjs/build/pdf.mjs";
const PDFJS_WORKER = "scripts/pdfjs/build/pdf.worker.mjs";
const DOC_CACHE_MAX = 3;

let _pdfjsPromise = null;
const _docCache   = new Map();   // url → Promise<PDFDocumentProxy>, insertion order = LRU

function _route(path) {
  return foundry.utils?.getRoute?.(path) ?? `/${path}`;
}

/** Lazily import pdf.js once. Resolves null if the library can't be loaded. */
export function loadPdfjs() {
  _pdfjsPromise ??= import(_route(PDFJS_LIB))
    .then(pdfjs => {
      pdfjs.GlobalWorkerOptions.workerSrc = _route(PDFJS_WORKER);
      return pdfjs;
    })
    .catch(err => {
      console.warn("campaign-manager | pdf.js unavailable, falling back to native PDF viewer:", err);
      return null;
    });
  return _pdfjsPromise;
}

async function _getPdfDocument(pdfjs, url) {
  let entry = _docCache.get(url);
  if (entry) {
    _docCache.delete(url);
    _docCache.set(url, entry);
    return entry;
  }
  // disableAutoFetch + disableStream: pdf.js only range-requests the parts it needs.
  entry = pdfjs.getDocument({ url, disableAutoFetch: true, disableStream: true }).promise;
  entry.catch(() => _docCache.delete(url));
  _docCache.set(url, entry);
  while (_docCache.size > DOC_CACHE_MAX) {
    const [oldUrl, oldDoc] = _docCache.entries().next().value;
    _docCache.delete(oldUrl);
    oldDoc.then(d => d.destroy()).catch(() => {});
  }
  return entry;
}

function _setStatus(container, text, isError = false) {
  container.querySelector("canvas")?.remove();
  let msg = container.querySelector(".cm-lv-pdf-status");
  if (!msg) {
    msg = document.createElement("p");
    msg.className = "cm-lv-pdf-status";
    container.append(msg);
  }
  msg.textContent = text;
  msg.classList.toggle("cm-lv-error", isError);
}

/**
 * Render physical page `pageNum` of the PDF at `url` into `container`, fitted to its width
 * and then scaled by `zoom` (1 = fit width; >1 overflows and scrolls).
 * A newer call on the same container cancels an older one.
 * Returns true on success (or when superseded), false if pdf.js is unavailable.
 */
export async function renderPdfPage(container, url, pageNum, zoom = 1) {
  const pdfjs = await loadPdfjs();
  if (!pdfjs) return false;

  const token = (container._cmPdfToken = (container._cmPdfToken ?? 0) + 1);
  const stale = () => container._cmPdfToken !== token;
  container._cmPdfTask?.cancel();
  container._cmPdfTask = null;
  if (!container.querySelector("canvas")) _setStatus(container, "Loading…");

  try {
    const doc = await _getPdfDocument(pdfjs, url);
    if (stale()) return true;
    if (pageNum < 1 || pageNum > doc.numPages) {
      _setStatus(container, `Page ${pageNum} is outside this PDF (1–${doc.numPages}).`, true);
      return true;
    }
    const page = await doc.getPage(pageNum);
    if (stale()) return true;

    const cssWidth = container.clientWidth;
    if (!cssWidth) return true;   // hidden; a resize will trigger a render once visible
    const fitScale = cssWidth / page.getViewport({ scale: 1 }).width;
    const viewport = page.getViewport({ scale: fitScale * zoom });
    const dpr      = window.devicePixelRatio || 1;

    // Draw into a fresh canvas and swap it in on completion, so paging doesn't flash blank.
    const canvas  = document.createElement("canvas");
    canvas.width  = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width  = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const task = page.render({
      canvasContext: canvas.getContext("2d"),
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
    });
    container._cmPdfTask = task;
    await task.promise;
    if (stale()) return true;
    container._cmPdfTask = null;

    container.replaceChildren(canvas);
    return true;
  } catch (err) {
    if (err?.name === "RenderingCancelledException" || stale()) return true;
    console.warn("campaign-manager | PDF render failed:", err);
    _setStatus(container, "Could not load PDF page.", true);
    return true;
  }
}
