// In-browser WebM → MP4 conversion for Flow 2.0 video downloads.
//
// Videos are recorded in the browser as WebM (MediaRecorder, VP9), but
// WebM does not play/share everywhere (iPhone, WhatsApp, some editors),
// so users can also download an H.264 MP4 (yuv420p, maximum compatibility).
//
// The conversion runs entirely in the browser with ffmpeg.wasm — no
// server, no paid service. It uses the SINGLE-THREADED ffmpeg core
// (@ffmpeg/core, NOT the -mt core), so it works on plain static hosting
// with NO SharedArrayBuffer / COOP+COEP headers. The core (~30 MB) is
// loaded lazily from a CDN only when the user first clicks "Download
// MP4", so the main bundle and first page load stay light. If the CDN
// cannot be reached (e.g. offline), conversion fails gracefully and the
// caller falls back to the WebM download, which always keeps working.

import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";

const CORE_VERSION = "0.12.6";

/** CDN bases for the single-threaded @ffmpeg/core ESM build, in try order. */
const CDN_BASES = [
  `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
  `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
];

let ffmpegPromise: Promise<FFmpeg> | null = null;
let jobCounter = 0;

/**
 * Turn a core file URL into something the ffmpeg worker can import.
 * CDN URLs go through toBlobURL (fetch + blob URL); file:// / data:
 * URLs are passed through unchanged (lets the core be self-hosted, and
 * lets the conversion be tested in Node against a local core build).
 */
async function toUsableUrl(url: string, mime: string): Promise<string> {
  if (url.startsWith("file://") || url.startsWith("data:")) return url;
  return toBlobURL(url, mime);
}

/**
 * Load (once, then cached) the ffmpeg core. Tries each CDN base in turn
 * and throws only if none of them loads. `coreBase` overrides the CDN
 * bases — used by tests to point at a local core build.
 */
async function loadFfmpeg(coreBase?: string): Promise<FFmpeg> {
  if (ffmpegPromise) return ffmpegPromise;
  ffmpegPromise = (async () => {
    const bases = coreBase ? [coreBase] : CDN_BASES;
    let lastErr: unknown = null;
    for (const base of bases) {
      try {
        const ffmpeg = new FFmpeg();
        const coreURL = await toUsableUrl(`${base}/ffmpeg-core.js`, "text/javascript");
        const wasmURL = await toUsableUrl(`${base}/ffmpeg-core.wasm`, "application/wasm");
        await ffmpeg.load({ coreURL, wasmURL });
        return ffmpeg;
      } catch (err) {
        lastErr = err;
      }
    }
    // Nothing loaded — clear the cache so a later retry can try again.
    ffmpegPromise = null;
    throw lastErr instanceof Error ? lastErr : new Error("Could not load the MP4 converter.");
  })();
  return ffmpegPromise;
}

/**
 * Convert a recorded WebM blob to an H.264 MP4 blob (yuv420p + faststart,
 * so it plays on iPhone, WhatsApp, editors and YouTube). `onProgress`
 * receives 0..1 as the encode progresses. Throws on any failure — the
 * caller shows a plain message and keeps the WebM download working.
 */
export async function convertWebmToMp4(
  webm: Blob,
  onProgress?: (ratio: number) => void,
  coreBase?: string,
): Promise<Blob> {
  const ffmpeg = await loadFfmpeg(coreBase);
  // Unique filenames per job so two conversions never clobber each other.
  const tag = ++jobCounter;
  const input = `input-${tag}.webm`;
  const output = `output-${tag}.mp4`;
  const onProg = onProgress
    ? ({ progress }: { progress: number }) =>
        onProgress(Math.max(0, Math.min(1, progress)))
    : undefined;
  if (onProg) ffmpeg.on("progress", onProg);
  try {
    await ffmpeg.writeFile(input, await fetchFile(webm));
    const code = await ffmpeg.exec([
      "-i",
      input,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-an",
      output,
    ]);
    if (code !== 0) throw new Error("MP4 conversion failed.");
    const data = await ffmpeg.readFile(output);
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    return new Blob([bytes as BlobPart], { type: "video/mp4" });
  } finally {
    if (onProg) ffmpeg.off("progress", onProg);
    // Best-effort cleanup — a failed delete must never break the download.
    await ffmpeg.deleteFile(input).catch(() => undefined);
    await ffmpeg.deleteFile(output).catch(() => undefined);
  }
}
