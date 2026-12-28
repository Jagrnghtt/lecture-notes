export type Course = {
  id: string;
  user_id: string;
  name: string;
  code: string | null;
  glossary: string[];
  created_at: string;
  updated_at: string;
};

export type Template = {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  instructions: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

export type LectureStatus =
  | "draft"
  | "recording"
  | "uploading"
  | "transcribing"
  | "generating"
  | "ready"
  | "failed";

export type Lecture = {
  id: string;
  user_id: string;
  course_id: string | null;
  template_id: string | null;
  title: string;
  recorded_at: string;
  duration_seconds: number;
  status: LectureStatus;
  created_at: string;
  updated_at: string;
};

export type SegmentStatus = "pending" | "uploaded" | "transcribed" | "failed";

export type Segment = {
  id: string;
  user_id: string;
  lecture_id: string;
  segment_index: number;
  storage_path: string;
  mime_type: string;
  duration_ms: number;
  size_bytes: number;
  status: SegmentStatus;
  created_at: string;
  updated_at: string;
};

export type TranscriptWord = {
  word: string;
  start: number;
  end: number;
};

export type Transcript = {
  id: string;
  user_id: string;
  lecture_id: string;
  segment_id: string | null;
  text: string;
  words: TranscriptWord[];
  model: string;
  created_at: string;
  updated_at: string;
};

export type Note = {
  id: string;
  user_id: string;
  lecture_id: string;
  template_id: string | null;
  title: string;
  content_md: string;
  model: string;
  created_at: string;
  updated_at: string;
};

export type JobKind = "transcribe" | "notes";

export type JobStatus = "queued" | "running" | "done" | "failed";

export type Job = {
  id: string;
  user_id: string;
  lecture_id: string;
  segment_id: string | null;
  kind: JobKind;
  status: JobStatus;
  run_after: string;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  payload: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function statusLabel(status: LectureStatus): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "recording":
      return "Recording";
    case "uploading":
      return "Uploading";
    case "transcribing":
      return "Transcribing";
    case "generating":
      return "Generating notes";
    case "ready":
      return "Ready";
    case "failed":
      return "Needs retry";
  }
}
