import { getStorageProvider } from "./index";

/**
 * Uploads that were started but never finished (tab closed, network dropped) leave their
 * parts in B2, and those parts count toward the 10 GB of free storage. Clear anything older
 * than a day, at most once every 12 hours per server instance. Called without awaiting from
 * the upload routes, so it never slows an upload down.
 */
const EVERY_MS = 12 * 60 * 60 * 1000;
let lastRun = 0;

export function cleanAbandonedUploadsSoon(): void {
  if (Date.now() - lastRun < EVERY_MS) return;
  lastRun = Date.now();
  void (async () => {
    try {
      const storage = getStorageProvider();
      const stale = await storage.listStaleMultipartUploads(24);
      for (const u of stale) await storage.abortUpload({ key: u.key, uploadId: u.uploadId }).catch(() => {});
      if (stale.length) console.log(`Cleared ${stale.length} unfinished upload(s) from storage.`);
    } catch (err) {
      console.warn("Unfinished-upload cleanup skipped:", err instanceof Error ? err.message : err);
    }
  })();
}
