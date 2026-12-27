const DB_NAME = "lecture-notes-recordings";
const DB_VERSION = 1;
const STORE_NAME = "segments";

export type LocalSegment = {
  id: string;
  lectureId: string;
  userId: string;
  segmentIndex: number;
  mimeType: string;
  extension: string;
  durationMs: number;
  sizeBytes: number;
  blob: Blob;
  createdAt: number;
  attempts: number;
  lastError: string | null;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this browser."));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("lectureId", "lectureId", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open local recording store."));
  });
}

function runTx<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () =>
          reject(req.error ?? new Error("Local storage operation failed."));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Local storage transaction failed."));
        };
      }),
  );
}

export function makeLocalSegmentId(
  lectureId: string,
  segmentIndex: number,
): string {
  return `${lectureId}:${segmentIndex}`;
}

export async function saveLocalSegment(segment: LocalSegment): Promise<void> {
  await runTx("readwrite", (store) => store.put(segment));
}

export async function listLocalSegments(): Promise<LocalSegment[]> {
  if (typeof indexedDB === "undefined") return [];
  const items = await runTx<LocalSegment[]>("readonly", (store) =>
    store.getAll(),
  );
  return (items ?? []).sort(
    (a, b) => a.createdAt - b.createdAt || a.segmentIndex - b.segmentIndex,
  );
}

export async function listLocalSegmentsForLecture(
  lectureId: string,
): Promise<LocalSegment[]> {
  const all = await listLocalSegments();
  return all
    .filter((item) => item.lectureId === lectureId)
    .sort((a, b) => a.segmentIndex - b.segmentIndex);
}

export async function recordLocalSegmentError(
  id: string,
  errorMessage: string,
): Promise<void> {
  const existing = await runTx<LocalSegment | undefined>("readonly", (store) =>
    store.get(id),
  );
  if (!existing) return;
  await runTx("readwrite", (store) =>
    store.put({
      ...existing,
      attempts: existing.attempts + 1,
      lastError: errorMessage,
    }),
  );
}

export async function deleteLocalSegment(id: string): Promise<void> {
  await runTx("readwrite", (store) => store.delete(id));
}
