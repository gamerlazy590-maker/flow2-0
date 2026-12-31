import { useEffect, useRef, useState } from "react";
import { VIDEO_DURATION_SECONDS } from "../lib/store";
import { convertWebmToMp4 } from "../lib/mp4";
import { trackEvent } from "../lib/analytics";
import type { AspectRatio, CameraMotion } from "../lib/store";

/**
 * Plays a generated keyframe as an 8-second motion clip on canvas and
 * exports it as WebM via MediaRecorder — or as MP4 (H.264) via an
 * in-browser ffmpeg.wasm conversion of that same WebM recording.
 *
 * MP4 uses the single-threaded ffmpeg core, loaded lazily from a CDN
 * only when the user first clicks "Download MP4", so it works on plain
 * static hosting with no special headers. If the converter cannot load
 * (e.g. offline), the MP4 button reports the failure plainly and the
 * WebM download keeps working.
 *
 * HONEST NOTE: this is an image-based camera move (zoom/pan over one AI
 * keyframe), not real AI motion. Real AI motion video needs a paid
 * text-to-video API, which this free build does not include.
 */
export function MotionClip({
  src,
  motion,
  aspectRatio,
  title,
}: {
  src: string;
  motion: CameraMotion;
  aspectRatio: AspectRatio;
  title: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [converting, setConverting] = useState(false);
  const [convertProgress, setConvertProgress] = useState(0);
  const [exportMsg, setExportMsg] = useState("");
  const playingRef = useRef(true);
  playingRef.current = playing;
  /** Last recorded WebM, so "Download MP4" right after "Download WebM" converts without re-recording. */
  const lastWebmRef = useRef<Blob | null>(null);

  const dims =
    aspectRatio === "9:16"
      ? { w: 540, h: 960 }
      : aspectRatio === "1:1"
        ? { w: 720, h: 720 }
        : { w: 960, h: 540 };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = src;
    let raf = 0;
    const start = performance.now();
    const DURATION = VIDEO_DURATION_SECONDS * 1000;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (!img.complete || img.naturalWidth === 0) return;
      const t = playingRef.current ? ((now - start) % (DURATION * 2)) / DURATION : 0.25;
      const phase = t <= 1 ? t : 2 - t; // ping-pong so the clip loops smoothly
      const ease = phase * phase * (3 - 2 * phase);
      let scale = 1.12;
      let dx = 0;
      if (motion === "zoom-in") scale = 1.05 + ease * 0.16;
      else if (motion === "zoom-out") scale = 1.21 - ease * 0.16;
      else if (motion === "pan-left") dx = (0.5 - ease) * 0.09;
      else if (motion === "pan-right") dx = (ease - 0.5) * 0.09;
      const cw = canvas.width;
      const ch = canvas.height;
      const base = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
      const w = img.naturalWidth * base * scale;
      const h = img.naturalHeight * base * scale;
      ctx2d.clearRect(0, 0, cw, ch);
      ctx2d.drawImage(img, (cw - w) / 2 + dx * cw, (ch - h) / 2, w, h);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [src, motion]);

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  /** Record the canvas for one full clip and return the WebM blob. */
  const recordWebm = (): Promise<Blob> =>
    new Promise((resolve, reject) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        reject(new Error("Canvas not ready."));
        return;
      }
      if (typeof MediaRecorder === "undefined" || !("captureStream" in canvas)) {
        reject(new Error("Video export isn't supported in this browser."));
        return;
      }
      setExporting(true);
      setExportMsg(`Recording your ${VIDEO_DURATION_SECONDS}-second clip…`);
      setPlaying(true);
      const stream = (
        canvas as HTMLCanvasElement & { captureStream: (fps: number) => MediaStream }
      ).captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
        ? "video/webm;codecs=vp9"
        : "video/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        setExporting(false);
        resolve(new Blob(chunks, { type: "video/webm" }));
      };
      recorder.onerror = () => {
        setExporting(false);
        reject(new Error("Recording failed."));
      };
      recorder.start();
      setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop();
      }, VIDEO_DURATION_SECONDS * 1000);
    });

  const exportWebm = async () => {
    if (exporting || converting) return;
    try {
      const blob = await recordWebm();
      lastWebmRef.current = blob;
      downloadBlob(blob, "flow2-video.webm");
      trackEvent("download_webm", { file_format: "webm", generation_kind: "video" });
      setExportMsg("Clip downloaded as WebM (8 seconds).");
    } catch (err) {
      setExportMsg(
        err instanceof Error ? err.message : "Video export isn't supported in this browser — the clip still plays here.",
      );
    }
  };

  const exportMp4 = async () => {
    if (exporting || converting) return;
    setConverting(true);
    setConvertProgress(0);
    try {
      // Reuse the last recording when there is one — no second 8s wait.
      const webm = lastWebmRef.current ?? (await recordWebm());
      lastWebmRef.current = webm;
      setExportMsg("Converting to MP4…");
      const mp4 = await convertWebmToMp4(webm, (p) => setConvertProgress(p));
      downloadBlob(mp4, "flow2-video.mp4");
      trackEvent("download_mp4", { file_format: "mp4", generation_kind: "video" });
      setExportMsg("Clip downloaded as MP4 (8 seconds).");
    } catch {
      setExportMsg("MP4 conversion failed — WebM download still works.");
    } finally {
      setConverting(false);
    }
  };

  const busy = exporting || converting;

  return (
    <div>
      <canvas
        ref={canvasRef}
        width={dims.w}
        height={dims.h}
        className="w-full rounded-xl border border-[var(--border)] bg-black"
        role="img"
        aria-label={`Playing AI video: ${title}`}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? "Pause video" : "Play video"}
          className="rounded-lg border border-[var(--border)] bg-white/5 px-3 py-1.5 text-sm hover:bg-white/10"
        >
          {playing ? "❚❚ Pause" : "▶ Play"}
        </button>
        <button
          type="button"
          onClick={exportWebm}
          disabled={busy}
          aria-label="Download video as WebM"
          className="grad-bg rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {exporting ? "Recording…" : "Download WebM"}
        </button>
        <button
          type="button"
          onClick={exportMp4}
          disabled={busy}
          aria-label="Download video as MP4"
          className="rounded-lg border border-[var(--border)] bg-white/5 px-3 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:opacity-50"
        >
          {converting
            ? convertProgress > 0
              ? `Converting to MP4… ${Math.round(convertProgress * 100)}%`
              : "Converting to MP4…"
            : "Download MP4"}
        </button>
        {exportMsg && <span className="text-xs text-[var(--dim)]">{exportMsg}</span>}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        This is an 8-second camera move over one AI-generated keyframe — not real AI motion.
        Download as WebM or MP4 — MP4 plays on iPhone, WhatsApp and most editors.
      </p>
    </div>
  );
}
