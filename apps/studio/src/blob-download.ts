/** Hand a Blob to the browser's download pipeline (anchor click), deferring the object-URL revoke so
 *  the download has committed first (immediate revoke cancels it in some browsers). A blob URL is a
 *  REFERENCE — for a disk-backed File (OPFS staging) the browser streams from disk, no memory copy. */
export function triggerBlobDownload(blob: Blob, name: string, revokeAfterMs: number): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs);
}
