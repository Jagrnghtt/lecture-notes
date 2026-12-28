import type { TranscriptWord } from "@/lib/types";

export const GEMINI_TRANSCRIBE_MODEL = "gemini-transcribe-1";

const INTERACTIONS_URL =
  "https://generativelanguage.googleapis.com/v1beta/interactions";
const FILES_UPLOAD_URL =
  "https://generativelanguage.googleapis.com/upload/v1beta/files";
const FILES_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/";
const API_REVISION = "2026-05-20";
const INLINE_AUDIO_LIMIT_BYTES = 14 * 1024 * 1024;
const DEFAULT_RATE_LIMIT_RETRY_SECONDS = 60;
const MAX_RETRY_SECONDS = 3600;

const SUPPORTED_GEMINI_AUDIO_MIMES = new Set([
  "audio/wav",
  "audio/mp3",
  "audio/aiff",
  "audio/aac",
  "audio/ogg",
  "audio/flac",
  "audio/mpeg",
  "audio/m4a",
  "audio/opus",
  "audio/webm",
  "audio/l16",
]);

export class GeminiApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  readonly isRateLimit: boolean;
  readonly isTransient: boolean;

  constructor(
    message: string,
    options: { status: number; retryAfterSeconds?: number | null },
  ) {
    super(message);
    this.name = "GeminiApiError";
    this.status = options.status;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.isRateLimit = options.status === 429;
    this.isTransient =
      options.status === 429 ||
      options.status === 408 ||
      options.status === 500 ||
      options.status === 502 ||
      options.status === 503 ||
      options.status === 504;
  }
}

export function normalizeGeminiAudioMime(rawMime: string): string {
  const base = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/mp4" || base === "audio/x-m4a") return "audio/m4a";
  if (SUPPORTED_GEMINI_AUDIO_MIMES.has(base)) return base;
  return "audio/m4a";
}

function parseSecondsString(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const simpleMatch = /^(\d+(?:\.\d+)?)s$/i.exec(trimmed);
  if (simpleMatch) {
    const secs = Number(simpleMatch[1]);
    return Number.isFinite(secs) && secs >= 0 ? secs : null;
  }
  const plain = Number(trimmed);
  if (Number.isFinite(plain) && plain >= 0) return plain;
  return null;
}

export function parseRetryAfterSeconds(
  retryAfterHeader: string | null,
  bodyText: string,
): number {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      return Math.min(MAX_RETRY_SECONDS, Math.ceil(numeric) + 2);
    }
    const dateMs = Date.parse(trimmed);
    if (Number.isFinite(dateMs)) {
      const diffSeconds = Math.ceil((dateMs - Date.now()) / 1000);
      if (diffSeconds > 0) {
        return Math.min(MAX_RETRY_SECONDS, diffSeconds + 2);
      }
    }
  }

  try {
    const parsed = JSON.parse(bodyText) as {
      error?: {
        message?: string;
        details?: Array<{ "@type"?: string; retryDelay?: string }>;
      };
    };
    const details = parsed.error?.details ?? [];
    for (const detail of details) {
      const delay = parseSecondsString(detail.retryDelay);
      if (delay !== null && delay > 0) {
        return Math.min(MAX_RETRY_SECONDS, Math.ceil(delay) + 2);
      }
    }
    const message = parsed.error?.message ?? "";
    const msgMatch = /retry in\s+(\d+(?:\.\d+)?)\s*s/i.exec(message);
    if (msgMatch) {
      const secs = Number(msgMatch[1]);
      if (Number.isFinite(secs) && secs > 0) {
        return Math.min(MAX_RETRY_SECONDS, Math.ceil(secs) + 2);
      }
    }
  } catch {
    // Non-JSON error body; fall back to default wait.
  }

  return DEFAULT_RATE_LIMIT_RETRY_SECONDS;
}

function extractErrorMessage(bodyText: string, status: number): string {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string };
      message?: string;
    };
    const msg = parsed.error?.message ?? parsed.message;
    if (typeof msg === "string" && msg.trim()) {
      return msg.trim().slice(0, 400);
    }
  } catch {
    // Ignore parse error.
  }
  const snippet = bodyText.trim().slice(0, 240);
  return snippet || `Gemini API returned HTTP ${status}.`;
}

type UploadedGeminiFile = {
  name: string;
  uri: string;
  mimeType: string;
  state?: string;
};

async function uploadGeminiFile(
  apiKey: string,
  bytes: Buffer,
  mimeType: string,
): Promise<UploadedGeminiFile> {
  const startRes = await fetch(FILES_UPLOAD_URL, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(bytes.byteLength),
      "X-Goog-Upload-Header-Content-Type": mimeType,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { mimeType } }),
  });

  if (!startRes.ok) {
    const bodyText = await startRes.text();
    throw new GeminiApiError(extractErrorMessage(bodyText, startRes.status), {
      status: startRes.status,
      retryAfterSeconds:
        startRes.status === 429
          ? parseRetryAfterSeconds(startRes.headers.get("retry-after"), bodyText)
          : null,
    });
  }

  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    throw new GeminiApiError("Gemini Files upload did not return an upload URL.", {
      status: 502,
    });
  }

  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": String(bytes.byteLength),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: new Uint8Array(bytes),
  });

  const uploadText = await uploadRes.text();
  if (!uploadRes.ok) {
    throw new GeminiApiError(extractErrorMessage(uploadText, uploadRes.status), {
      status: uploadRes.status,
      retryAfterSeconds:
        uploadRes.status === 429
          ? parseRetryAfterSeconds(
              uploadRes.headers.get("retry-after"),
              uploadText,
            )
          : null,
    });
  }

  const parsed = JSON.parse(uploadText) as { file?: UploadedGeminiFile };
  const file = parsed.file;
  if (!file?.name || !file.uri) {
    throw new GeminiApiError("Gemini Files upload returned invalid metadata.", {
      status: 502,
    });
  }

  // Wait briefly if the uploaded audio file is still processing.
  let current = file;
  for (let i = 0; i < 6 && current.state === "PROCESSING"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const statusRes = await fetch(`${FILES_BASE_URL}${current.name}`, {
      headers: { "x-goog-api-key": apiKey },
    });
    if (!statusRes.ok) break;
    current = (await statusRes.json()) as UploadedGeminiFile;
  }

  if (current.state === "FAILED") {
    throw new GeminiApiError("Gemini failed to process uploaded audio.", {
      status: 502,
    });
  }

  return current;
}

async function deleteGeminiFileQuietly(apiKey: string, name: string) {
  try {
    await fetch(`${FILES_BASE_URL}${name}`, {
      method: "DELETE",
      headers: { "x-goog-api-key": apiKey },
    });
  } catch {
    // Best-effort cleanup; uploaded files also auto-expire.
  }
}

type InteractionAnnotation = {
  type?: string;
  text?: string;
  word?: string;
  start_index?: number;
  end_index?: number;
  start_offset?: string | number;
  end_offset?: string | number;
};

type InteractionContent = {
  type?: string;
  text?: string;
  annotations?: InteractionAnnotation[];
};

type InteractionStep = {
  type?: string;
  content?: InteractionContent[];
};

type InteractionsResponse = {
  steps?: InteractionStep[];
};

function parseInteractionTranscript(payload: InteractionsResponse): {
  text: string;
  words: TranscriptWord[];
} {
  const chunks: string[] = [];
  const words: TranscriptWord[] = [];

  for (const step of payload.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const content of step.content ?? []) {
      if (content.type !== "text" || typeof content.text !== "string") continue;

      const text = content.text;
      const trimmed = text.trim();
      if (trimmed) {
        chunks.push(trimmed);
      }

      const utf8 = Buffer.from(text, "utf8");
      for (const ann of content.annotations ?? []) {
        if (ann.type !== "word_info") continue;

        let word = "";
        if (
          typeof ann.start_index === "number" &&
          typeof ann.end_index === "number" &&
          ann.end_index > ann.start_index &&
          ann.start_index >= 0 &&
          ann.end_index <= utf8.byteLength
        ) {
          word = utf8.subarray(ann.start_index, ann.end_index).toString("utf8").trim();
        }
        if (!word) {
          word = (ann.text ?? ann.word ?? "").trim();
        }
        if (!word) continue;

        const start = parseSecondsString(ann.start_offset) ?? 0;
        const end = parseSecondsString(ann.end_offset) ?? start;
        words.push({ word, start, end });
      }
    }
  }

  return { text: chunks.join(" "), words };
}

export async function transcribeAudioSegment(params: {
  bytes: Buffer;
  mimeType: string;
}): Promise<{ text: string; words: TranscriptWord[]; model: string }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiApiError(
      "GEMINI_API_KEY is not configured on the server.",
      { status: 500 },
    );
  }

  const mimeType = normalizeGeminiAudioMime(params.mimeType);
  let uploaded: UploadedGeminiFile | null = null;

  try {
    let audioBlock:
      | { type: "audio"; uri: string; mime_type: string }
      | { type: "audio"; data: string; mime_type: string };

    if (params.bytes.byteLength > INLINE_AUDIO_LIMIT_BYTES) {
      const file = await uploadGeminiFile(apiKey, params.bytes, mimeType);
      uploaded = file;
      audioBlock = {
        type: "audio",
        uri: file.uri,
        mime_type: file.mimeType || mimeType,
      };
    } else {
      audioBlock = {
        type: "audio",
        data: params.bytes.toString("base64"),
        mime_type: mimeType,
      };
    }

    // Per AGENTS.md: do NOT send custom vocabulary with word-level timestamps.
    const response = await fetch(INTERACTIONS_URL, {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
        "Api-Revision": API_REVISION,
      },
      body: JSON.stringify({
        model: GEMINI_TRANSCRIBE_MODEL,
        store: false,
        input: [audioBlock],
        generation_config: {
          transcription_config: {
            mode: {
              type: "verbatim",
              timestamp_granularities: ["word"],
            },
          },
        },
      }),
    });

    const bodyText = await response.text();
    if (!response.ok) {
      throw new GeminiApiError(extractErrorMessage(bodyText, response.status), {
        status: response.status,
        retryAfterSeconds:
          response.status === 429
            ? parseRetryAfterSeconds(response.headers.get("retry-after"), bodyText)
            : null,
      });
    }

    const parsed = JSON.parse(bodyText) as InteractionsResponse;
    const { text, words } = parseInteractionTranscript(parsed);

    return {
      text,
      words,
      model: GEMINI_TRANSCRIBE_MODEL,
    };
  } finally {
    if (uploaded) {
      await deleteGeminiFileQuietly(apiKey, uploaded.name);
    }
  }
}
