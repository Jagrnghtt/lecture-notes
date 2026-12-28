const DB_NAME = "lecture-notes-recordings";
const DB_VERSION = 1;
const STORE_NAME = "segments";

const IDB_OPEN_TIMEOUT_MS = 10_000;
const IDB_TX_TIMEOUT_MS = 15_000;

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

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);

    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        globalThis.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function openDb(): Promise<IDBDatabase> {
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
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

    request.onblocked = () =>
      reject(new Error("Local recording store is busy in another tab."));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open local recording store."));
  });

  return withTimeout(
    promise,
    IDB_OPEN_TIMEOUT_MS,
    "Timed out opening local recording storage.",
  );
}

function runTx<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
  timeoutMs = IDB_TX_TIMEOUT_MS,
): Promise<T> {
  return openDb().then((db) => {
    const txPromise = new Promise<T>((resolve, reject) => {
      let settled = false;
      const done = (cb: () => void) => {
        if (settled) return;
        settled = true;
        cb();
      };

      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      const req = fn(store);
      let result: T;

      req.onsuccess = () => {
        result = req.result;
      };
      req.onerror = () => {
        done(() =>
          reject(req.error ?? new Error("Local storage operation failed.")),
        );
      };
      tx.oncomplete = () => {
        db.close();
        done(() => resolve(result));
      };
      tx.onabort = () => {
        db.close();
        done(() =>
          reject(tx.error ?? new Error("Local storage transaction aborted.")),
        );
      };
      tx.onerror = () => {
        db.close();
        done(() =>
          reject(tx.error ?? new Error("Local storage transaction failed.")),
        );
      };
    });

    return withTimeout(
      txPromise,
      timeoutMs,
      "Timed out writing to local recording storage.",
    ).catch((err) => {
      try {
        db.close();
      } catch {
        // ignore
      }
      throw err;
    });
  });
}

export function makeLocalSegmentId(
  lectureId: string,
  segmentIndex: number,
): string {
  return `${lectureId}:${segmentIndex}`;
}

export async function saveLocalSegment(segment: LocalSegment): Promise<void> {
  await runTx("readwrite", (store) => store.put(segment), 20_000);
}

export async function listLocalSegments(): Promise<LocalSegment[]> {
  if (typeof indexedDB === "undefined") return [];
  const items = await runTx<LocalSegment[]>(
    "readonly",
    (store) => store.getAll(),
    10_000,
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
  const existing = await runTx<LocalSegment | undefined>(
    "readonly",
    (store) => store.get(id),
    8_000,
  );
  if (!existing) return;
  await runTx(
    "readwrite",
    (store) =>
      store.put({
        ...existing,
        attempts: existing.attempts + 1,
        lastError: errorMessage,
      }),
    8_000,
  );
}

export async function deleteLocalSegment(id: string): Promise<void> {
  await runTx("readwrite", (store) => store.delete(id), 8_000);
}

export function downloadLocalSegment(segment: LocalSegment): void {
  const url = URL.createObjectURL(segment.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `lecture-${segment.lectureId.slice(0, 8)}-seg-${String(
    segment.segmentIndex + 1,
  ).padStart(2, "0")}.${segment.extension || "m4a"}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
