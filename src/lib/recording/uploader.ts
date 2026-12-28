import type { SupabaseClient } from "@supabase/supabase-js";
import {
  deleteLocalSegment,
  recordLocalSegmentError,
  withTimeout,
  type LocalSegment,
} from "./db";
import type { Segment } from "../types";

export const AUDIO_BUCKET = "audio";

const STORAGE_UPLOAD_TIMEOUT_MS = 45_000;
const DB_UPSERT_TIMEOUT_MS = 20_000;
const SYNC_DURATION_TIMEOUT_MS = 15_000;

export function buildStoragePath(segment: {
  userId: string;
  lectureId: string;
  segmentIndex: number;
  extension: string;
}): string {
  const padded = String(segment.segmentIndex).padStart(4, "0");
  return `${segment.userId}/${segment.lectureId}/${padded}.${segment.extension}`;
}

export type UploadSegmentResult =
  | { ok: true; segment: Segment }
  | { ok: false; error: string };

async function recordErrorQuietly(id: string, message: string) {
  try {
    await recordLocalSegmentError(id, message);
  } catch {
    // Keep going even if updating the metadata in IndexedDB times out.
  }
}

export async function uploadLocalSegment(
  supabase: SupabaseClient,
  local: LocalSegment,
): Promise<UploadSegmentResult> {
  const storagePath = buildStoragePath(local);

  try {
    const uploadResult = await withTimeout(
      supabase.storage.from(AUDIO_BUCKET).upload(storagePath, local.blob, {
        contentType: local.mimeType,
        upsert: true,
      }),
      STORAGE_UPLOAD_TIMEOUT_MS,
      "Upload timed out. Your audio is still saved on this device.",
    );

    if (uploadResult.error) {
      await recordErrorQuietly(local.id, uploadResult.error.message);
      return { ok: false, error: uploadResult.error.message };
    }

    const dbResult = await withTimeout(
      Promise.resolve(
        supabase
          .from("segments")
          .upsert(
            {
              user_id: local.userId,
              lecture_id: local.lectureId,
              segment_index: local.segmentIndex,
              storage_path: storagePath,
              mime_type: local.mimeType,
              duration_ms: Math.max(0, Math.round(local.durationMs)),
              size_bytes: local.sizeBytes,
              status: "uploaded",
            },
            { onConflict: "lecture_id,segment_index" },
          )
          .select("*")
          .single(),
      ),
      DB_UPSERT_TIMEOUT_MS,
      "Saving segment details timed out. Your audio is still saved on this device.",
    );

    if (dbResult.error) {
      await recordErrorQuietly(local.id, dbResult.error.message);
      return { ok: false, error: dbResult.error.message };
    }

    // Only delete the IndexedDB backup after BOTH Storage upload and DB save succeed.
    try {
      await deleteLocalSegment(local.id);
    } catch {
      // Upload already succeeded remotely; local copy can be cleaned up later.
    }
    return { ok: true, segment: dbResult.data as Segment };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Upload failed. Saved on device.";
    await recordErrorQuietly(local.id, message);
    return { ok: false, error: message };
  }
}

export async function syncLectureDuration(
  supabase: SupabaseClient,
  lectureId: string,
): Promise<void> {
  try {
    const { data } = await withTimeout(
      Promise.resolve(
        supabase
          .from("segments")
          .select("duration_ms")
          .eq("lecture_id", lectureId),
      ),
      SYNC_DURATION_TIMEOUT_MS,
      "Timed out syncing lecture duration.",
    );

    if (!data) return;

    const totalMs = data.reduce(
      (sum, row) => sum + (Number(row.duration_ms) || 0),
      0,
    );
    const durationSeconds = Math.round(totalMs / 1000);

    await withTimeout(
      Promise.resolve(
        supabase
          .from("lectures")
          .update({ duration_seconds: durationSeconds })
          .eq("id", lectureId),
      ),
      SYNC_DURATION_TIMEOUT_MS,
      "Timed out updating lecture duration.",
    );
  } catch {
    // Non-fatal metadata update; audio is already safely uploaded.
  }
}
