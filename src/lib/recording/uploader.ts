import type { SupabaseClient } from "@supabase/supabase-js";
import {
  deleteLocalSegment,
  recordLocalSegmentError,
  type LocalSegment,
} from "./db";
import type { Segment } from "../types";

export const AUDIO_BUCKET = "audio";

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

export async function uploadLocalSegment(
  supabase: SupabaseClient,
  local: LocalSegment,
): Promise<UploadSegmentResult> {
  const storagePath = buildStoragePath(local);

  try {
    const { error: uploadError } = await supabase.storage
      .from(AUDIO_BUCKET)
      .upload(storagePath, local.blob, {
        contentType: local.mimeType,
        upsert: true,
      });

    if (uploadError) {
      await recordLocalSegmentError(local.id, uploadError.message);
      return { ok: false, error: uploadError.message };
    }

    const { data, error: dbError } = await supabase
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
      .single();

    if (dbError) {
      await recordLocalSegmentError(local.id, dbError.message);
      return { ok: false, error: dbError.message };
    }

    // Only delete the IndexedDB backup after BOTH Storage upload and DB save succeed.
    await deleteLocalSegment(local.id);
    return { ok: true, segment: data as Segment };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Upload failed. Saved on device.";
    await recordLocalSegmentError(local.id, message);
    return { ok: false, error: message };
  }
}

export async function syncLectureDuration(
  supabase: SupabaseClient,
  lectureId: string,
): Promise<void> {
  const { data } = await supabase
    .from("segments")
    .select("duration_ms")
    .eq("lecture_id", lectureId);

  if (!data) return;

  const totalMs = data.reduce(
    (sum, row) => sum + (Number(row.duration_ms) || 0),
    0,
  );
  const durationSeconds = Math.round(totalMs / 1000);

  await supabase
    .from("lectures")
    .update({ duration_seconds: durationSeconds })
    .eq("id", lectureId);
}
