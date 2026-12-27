const CANDIDATE_MIME_TYPES = [
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
];

export type SupportedAudioFormat = {
  recorderMimeType: string;
  baseMimeType: string;
  extension: string;
};

export function baseMimeType(mime: string): string {
  const clean = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (clean === "audio/x-m4a") return "audio/mp4";
  return clean || "audio/mp4";
}

export function extensionForMime(mime: string): string {
  const base = baseMimeType(mime);
  if (base === "audio/mp4") return "m4a";
  if (base === "audio/webm") return "webm";
  if (base === "audio/ogg") return "ogg";
  if (base === "audio/wav") return "wav";
  if (base === "audio/mpeg") return "mp3";
  return "m4a";
}

export function pickSupportedAudioFormat(): SupportedAudioFormat | null {
  if (
    typeof window === "undefined" ||
    typeof window.MediaRecorder === "undefined"
  ) {
    return null;
  }

  const isSupported =
    typeof window.MediaRecorder.isTypeSupported === "function"
      ? (mime: string) => window.MediaRecorder.isTypeSupported(mime)
      : () => false;

  const matched = CANDIDATE_MIME_TYPES.find((mime) => isSupported(mime));
  if (!matched) {
    return null;
  }

  const base = baseMimeType(matched);
  return {
    recorderMimeType: matched,
    baseMimeType: base,
    extension: extensionForMime(base),
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
