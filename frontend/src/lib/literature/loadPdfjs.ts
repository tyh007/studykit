/**
 * pdf.js, loaded the first time a PDF is actually read.
 *
 * pdf.js is several hundred KiB: importing it statically put it in the
 * entry bundle (every page paid for it). Everything outside the viewers
 * goes through here instead, which also sets the worker once — before,
 * that relied on another module setting it as a side effect of loading.
 */

type Pdfjs = typeof import('pdfjs-dist');

let loading: Promise<Pdfjs> | null = null;

export function loadPdfjs(): Promise<Pdfjs> {
  if (!loading) {
    loading = import('pdfjs-dist').then((pdfjs) => {
      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      }
      return pdfjs;
    });
    // A failed load (e.g. offline chunk fetch) can be tried again.
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}
