/**
 * Captions made on this computer: Whisper runs in the browser (WebGPU where available, else WASM), so a
 * patient's voice is never uploaded. The model (~75 MB) downloads once and is cached by the browser.
 */
type Segment = { start: number; end: number; text: string };
type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string; chunks?: Array<{ timestamp: [number, number | null]; text: string }> }>;

let asr: Promise<Asr> | null = null;

function loadModel(onProgress?: (p: number) => void): Promise<Asr> {
  if (!asr) {
    asr = (async () => {
      const { pipeline } = await import("@huggingface/transformers");
      const device = typeof navigator !== "undefined" && "gpu" in navigator ? "webgpu" : "wasm";
      const p = await pipeline("automatic-speech-recognition", "onnx-community/whisper-base", {
        device,
        dtype: device === "webgpu" ? "fp32" : "q8",
        progress_callback: (e: { status?: string; progress?: number }) => {
          if (e.status === "progress" && typeof e.progress === "number") onProgress?.(e.progress / 100);
        },
      } as never);
      return p as unknown as Asr;
    })();
    asr.catch(() => (asr = null));
  }
  return asr;
}

/** 16 kHz mono samples for [start, end] of a media file. */
async function decode(file: Blob, start: number, end: number): Promise<Float32Array> {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const s = Math.max(0, start);
    const e = Math.min(buf.duration, end);
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil((e - s) * 16000)), 16000);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start(0, s, e - s);
    return (await off.startRendering()).getChannelData(0);
  } finally {
    void ctx.close();
  }
}

/** Transcribes [start, end] of a clip; segment times are in the clip's own seconds. */
export async function transcribeClip(file: Blob, start: number, end: number, language: "english" | null, onProgress?: (stage: string, p: number) => void): Promise<Segment[]> {
  onProgress?.("Getting the caption engine ready", 0);
  const model = await loadModel((p) => onProgress?.("Downloading the caption engine (once)", p));
  onProgress?.("Listening", 0);
  const audio = await decode(file, start, end);
  const out = await model(audio, { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5, ...(language ? { language, task: "transcribe" } : {}) });
  const segs = (out.chunks ?? [{ timestamp: [0, audio.length / 16000] as [number, number], text: out.text }]).map((c) => ({
    start: start + (c.timestamp[0] ?? 0),
    end: start + (c.timestamp[1] ?? (c.timestamp[0] ?? 0) + 3),
    text: c.text.replace(/\s+/g, " ").trim(),
  }));
  return segs.filter((s) => s.text && !/^\[.*\]$/.test(s.text));
}
