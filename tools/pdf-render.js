/* ============================================================
   PDF page rendering — draws single PDF pages to a <canvas> with
   Foundry's bundled pdf.js library (served statically at
   /scripts/pdfjs/build/). Only the byte ranges of the drawn page
   are fetched, and there is no viewer chrome.

   Loading reports progress ("Loading… 12 MB / 250 MB") so a slow
   download — e.g. a server that ignores HTTP range requests, forcing
   the whole PDF down — is visible instead of an indefinite spinner,
   and logs per-stage timings to the console.
   ============================================================ */

const PDFJS_LIB    = "scripts/pdfjs/build/pdf.mjs";
const PDFJS_WORKER = "scripts/pdfjs/build/pdf.worker.mjs";
const DOC_CACHE_MAX = 3;
const SLOW_MS       = 15000;   // after this, the status adds a "still loading" note
const PDF_MAX_RETRIES    = 2;     // re-open + re-render attempts after a failure (e.g. a dropped range request)
const PDF_RETRY_DELAY_MS = 300;   // × attempt number

let _pdfjsPromise = null;
// url → entry, insertion order = LRU. entry = {
//   task: PDFDocumentLoadingTask, promise: Promise<PDFDocumentProxy>, listeners: Set<fn(progress)>,
//   refs: renders currently using it, retired: out of the cache — destroyed once refs hits 0 }
const _docCache   = new Map();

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

function _getPdfDocument(pdfjs, url) {
  let entry = _docCache.get(url);
  if (entry) {
    _docCache.delete(url);
    _docCache.set(url, entry);
    return entry;
  }
  // disableAutoFetch + disableStream: pdf.js only range-requests the parts it needs.
  const task      = pdfjs.getDocument({ url, disableAutoFetch: true, disableStream: true });
  const listeners = new Set();
  task.onProgress = (p) => { for (const fn of listeners) { try { fn(p); } catch (e) {} } };
  const t0 = performance.now();
  entry = { task, listeners, promise: task.promise, refs: 0, retired: false };
  entry.promise
    .then(doc => console.info(`campaign-manager | PDF opened in ${Math.round(performance.now() - t0)} ms (${doc.numPages} pages): ${url}`))
    .catch(err => {
      console.warn(`campaign-manager | PDF failed to open after ${Math.round(performance.now() - t0)} ms: ${url}`, err);
      _invalidate(url, entry);   // let a later attempt retry
    });
  _docCache.set(url, entry);
  while (_docCache.size > DOC_CACHE_MAX) {
    const [oldUrl, oldEntry] = _docCache.entries().next().value;
    _docCache.delete(oldUrl);
    _retire(oldEntry);   // destroyed only once no in-flight render still uses it
  }
  return entry;
}

/** Mark an entry as out of the cache; destroy it now if nothing is using it. */
function _retire(entry) {
  entry.retired = true;
  if (entry.refs <= 0) _destroy(entry);
}

function _release(entry) {
  entry.refs--;
  if (entry.retired && entry.refs <= 0) _destroy(entry);
}

function _destroy(entry) {
  if (entry.destroyed) return;
  entry.destroyed = true;
  // Destroying the loading task aborts a pending load and destroys a loaded document.
  try { entry.task.destroy()?.catch?.(() => {}); } catch (e) {}
}

/**
 * Drop `entry` from the cache (if it is still the cached one for `url`) and retire it.
 * pdf.js keeps rejected page promises inside a document, so after a failed page fetch
 * the document must be re-opened, not reused.
 */
function _invalidate(url, entry) {
  if (_docCache.get(url) === entry) _docCache.delete(url);
  _retire(entry);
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

const _mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

/**
 * Render physical page `pageNum` of the PDF at `url` into `container`, fitted to its width
 * and then scaled by `zoom` (1 = fit width; >1 overflows and scrolls).
 * A newer call on the same container cancels an older one.
 *
 * Resolves to one of:
 *   "done"        — page drawn (or an out-of-range message shown)
 *   "superseded"  — a newer render on this container took over
 *   "hidden"      — container had no width when ready to draw; nothing drawn
 *   "failed"      — load / render error (message shown)
 *   false         — pdf.js unavailable (caller falls back to the native viewer)
 * Callers should only treat "done" / "superseded" as settled; retry the others.
 */
export async function renderPdfPage(container, url, pageNum, zoom = 1) {
  // Claim the container before any await, so a clear/newer render during pdf.js loading supersedes this one.
  const token = (container._cmPdfToken = (container._cmPdfToken ?? 0) + 1);
  const stale = () => container._cmPdfToken !== token;
  container._cmPdfTask?.cancel();
  container._cmPdfTask = null;

  const pdfjs = await loadPdfjs();
  if (stale()) return "superseded";
  if (!pdfjs) return false;

  pageNum = parseInt(pageNum, 10) || 1;
  if (!container.querySelector("canvas")) _setStatus(container, "Loading…");

  // Progress + "still loading" note while the document downloads.
  const started = performance.now();
  let lastProgress = "";
  const showProgress = () => {
    if (stale() || container.querySelector("canvas")) return;
    const slow = performance.now() - started > SLOW_MS
      ? " — still loading (large PDFs or slow connections can take a while)" : "";
    _setStatus(container, `Loading…${lastProgress}${slow}`);
  };
  const onProgress = ({ loaded, total }) => {
    if (!loaded) return;
    lastProgress = total ? ` ${_mb(loaded)} / ${_mb(total)}` : ` ${_mb(loaded)}`;
    showProgress();
  };
  const slowTimer = setTimeout(showProgress, SLOW_MS);

  try {
    for (let attempt = 0; ; attempt++) {
      if (attempt) {
        await new Promise(r => setTimeout(r, PDF_RETRY_DELAY_MS * attempt));
        if (stale()) return "superseded";
      }
      try {
        return await _renderAttempt(pdfjs, container, url, pageNum, zoom, stale, onProgress);
      } catch (err) {
        if (err?.name === "RenderingCancelledException" || stale()) return "superseded";
        if (attempt < PDF_MAX_RETRIES) {
          console.info(`campaign-manager | PDF render failed, retrying (${attempt + 1}/${PDF_MAX_RETRIES}):`, err);
          continue;
        }
        console.warn("campaign-manager | PDF render failed:", err);
        _setStatus(container, "Could not load PDF page.", true);
        return "failed";
      }
    }
  } finally {
    clearTimeout(slowTimer);
  }
}

/** One open-and-draw attempt. Throws on load/render errors; the caller decides whether to retry. */
async function _renderAttempt(pdfjs, container, url, pageNum, zoom, stale, onProgress) {
  const entry = _getPdfDocument(pdfjs, url);
  entry.refs++;
  entry.listeners.add(onProgress);
  try {
    const doc = await entry.promise;
    if (stale()) return "superseded";
    if (pageNum < 1 || pageNum > doc.numPages) {
      _setStatus(container, `Page ${pageNum} is outside this PDF (1–${doc.numPages}).`, true);
      return "done";
    }
    const tPage = performance.now();
    const page  = await doc.getPage(pageNum);
    if (stale()) return "superseded";
    const pageMs = Math.round(performance.now() - tPage);
    if (pageMs > 2000) console.info(`campaign-manager | PDF page ${pageNum} took ${pageMs} ms to fetch`);

    const cssWidth = container.clientWidth;
    if (!cssWidth) return "hidden";   // hidden mid-load; caller retries once visible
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
    if (stale()) return "superseded";
    container._cmPdfTask = null;

    container.replaceChildren(canvas);
    return "done";
  } catch (err) {
    // Drop the (possibly poisoned) document so the next attempt re-opens it from scratch.
    if (err?.name !== "RenderingCancelledException" && !stale()) _invalidate(url, entry);
    throw err;
  } finally {
    entry.listeners.delete(onProgress);
    _release(entry);
  }
}
