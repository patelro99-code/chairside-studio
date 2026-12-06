"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { saveAssetEdit, type MediaResult } from "../actions";

type Rect = { x: number; y: number; w: number; h: number };
type Redaction = Rect & { style: "block" | "blur" };
interface Recipe {
  crop?: Rect | null;
  redactions?: Redaction[];
  rotate?: 0 | 90 | 180 | 270;
  flip?: boolean;
}

const ASPECTS: Array<[string, number | null]> = [
  ["Free", null],
  ["1:1", 1],
  ["4:5", 4 / 5],
  ["9:16", 9 / 16],
  ["16:9", 16 / 9],
  ["4:3", 4 / 3],
];

export function Editor({
  practiceId,
  assetId,
  originalSrc,
  editedSrc,
  initialRecipe,
  faceBoxes,
  faceProvider,
}: {
  practiceId: string;
  assetId: string;
  originalSrc: string;
  editedSrc: string | null;
  initialRecipe: Recipe;
  faceBoxes: Rect[];
  faceProvider: string | null;
}) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<"crop" | "block" | "blur">("crop");
  const [aspect, setAspect] = useState<number | null>(null);
  const [crop, setCrop] = useState<Rect | null>(initialRecipe.crop ?? null);
  const [redactions, setRedactions] = useState<Redaction[]>(initialRecipe.redactions ?? []);
  const [rotate, setRotate] = useState<0 | 90 | 180 | 270>(initialRecipe.rotate ?? 0);
  const [flip, setFlip] = useState(Boolean(initialRecipe.flip));
  const [draft, setDraft] = useState<Rect | null>(null);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [result, setResult] = useState<MediaResult | null>(null);
  const [pending, startTransition] = useTransition();
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);

  // Rotation/flip are previewed with CSS; boxes are drawn in the rotated frame the server also uses.
  const rotated = rotate === 90 || rotate === 270;
  const frameRatio = natural ? (rotated ? natural.h / natural.w : natural.w / natural.h) : 4 / 3;

  const pos = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };

  function rectFrom(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
    let w = Math.abs(b.x - a.x);
    let h = Math.abs(b.y - a.y);
    if (tool === "crop" && aspect) {
      // aspect is width/height in pixels; convert to frame-fraction space
      const target = aspect / frameRatio;
      if (w / Math.max(h, 1e-6) > target) w = h * target;
      else h = w / target;
    }
    return { x: b.x < a.x ? a.x - w : a.x, y: b.y < a.y ? a.y - h : a.y, w, h };
  }

  const recipe: Recipe = { crop, redactions, rotate, flip };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          {(["crop", "block", "blur"] as const).map((t) => (
            <button key={t} onClick={() => setTool(t)} className={`rounded-md border px-3 py-1 ${tool === t ? "border-brand bg-brand text-white" : "border-stone-300"}`}>
              {t === "crop" ? "Crop" : t === "block" ? "Cover (solid)" : "Cover (pixelate)"}
            </button>
          ))}
          {tool === "crop" &&
            ASPECTS.map(([l, v]) => (
              <button key={l} onClick={() => setAspect(v)} className={`rounded px-2 py-1 text-xs ${aspect === v ? "bg-stone-800 text-white" : "bg-stone-100"}`}>
                {l}
              </button>
            ))}
          <span className="mx-2 h-5 w-px bg-stone-300" />
          <button onClick={() => { setRotate(((rotate + 90) % 360) as 0 | 90 | 180 | 270); setCrop(null); setRedactions([]); }} className="rounded-md border border-stone-300 px-2 py-1">
            Rotate
          </button>
          <button onClick={() => { setFlip(!flip); setCrop(null); setRedactions([]); }} className="rounded-md border border-stone-300 px-2 py-1">
            Mirror
          </button>
        </div>

        <div className="relative mx-auto w-full max-w-3xl touch-none select-none overflow-hidden rounded-lg bg-stone-900" style={{ aspectRatio: String(frameRatio) }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={originalSrc}
            alt="Original"
            draggable={false}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            className="absolute left-1/2 top-1/2 max-w-none"
            style={{
              width: rotated ? `${100 * frameRatio}%` : "100%",
              height: rotated ? `${100 / frameRatio}%` : "100%",
              transform: `translate(-50%, -50%) rotate(${rotate}deg) scaleX(${flip ? -1 : 1})`,
            }}
          />
          <div
            ref={box}
            className="absolute inset-0 cursor-crosshair"
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              setStart(pos(e));
            }}
            onPointerMove={(e) => start && setDraft(rectFrom(start, pos(e)))}
            onPointerUp={() => {
              if (draft && draft.w > 0.01 && draft.h > 0.01) {
                if (tool === "crop") setCrop(draft);
                else setRedactions((r) => [...r, { ...draft, style: tool }]);
              }
              setStart(null);
              setDraft(null);
            }}
          >
            {crop && (
              <div className="pointer-events-none absolute border-2 border-white" style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%`, boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)" }} />
            )}
            {redactions.map((r, i) => (
              <div key={i} className={`pointer-events-none absolute ${r.style === "block" ? "bg-black" : "bg-stone-500/90 backdrop-blur"}`} style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} />
            ))}
            {rotate === 0 && !flip &&
              faceBoxes.map((f, i) => (
                <div key={`f${i}`} className="pointer-events-none absolute border-2 border-dashed border-red-500" style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }} />
              ))}
            {draft && <div className="pointer-events-none absolute border-2 border-dashed border-amber-300" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }} />}
          </div>
        </div>
        <p className="mt-2 text-xs text-stone-500">
          Drag to {tool === "crop" ? "set the crop" : "cover an area"}. Covers are burned into the pixels before cropping, so they can&apos;t be undone in the
          saved copy. The original stays private to clinicians.
        </p>
      </div>

      <aside className="space-y-4">
        <div className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
          <h3 className="font-semibold">Anonymisation checklist</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-stone-700">
            <li>No full face or eyes (crop to lips/teeth, or cover)</li>
            <li>No tattoos, birthmarks, piercings or distinctive jewellery</li>
            <li>No names, charts, wristbands or screens in shot</li>
            <li>Radiographs: patient details burned into the image are covered</li>
          </ul>
          {faceProvider === "rekognition" && faceBoxes.length > 0 && <p className="mt-2 text-red-700">Red dashed boxes: faces detected in the last saved edit.</p>}
          {faceProvider !== "rekognition" && <p className="mt-2 text-xs text-stone-500">Automated face detection switches on when AWS keys are added.</p>}
        </div>
        <div className="space-y-2">
          <button
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const r = await saveAssetEdit(practiceId, assetId, recipe);
                setResult(r);
                router.refresh();
              })
            }
            className="w-full rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {pending ? "Saving…" : "Save edited copy"}
          </button>
          <button onClick={() => { setCrop(null); setRedactions([]); }} className="w-full rounded-md border border-stone-300 px-4 py-2 text-sm">
            Clear crop and covers
          </button>
          {redactions.length > 0 && (
            <button onClick={() => setRedactions((r) => r.slice(0, -1))} className="w-full text-xs text-stone-600 underline">
              Undo last cover
            </button>
          )}
          {result && <p className={`text-sm ${result.ok ? "text-green-700" : "text-red-700"}`}>{result.message}</p>}
        </div>
        {editedSrc && (
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-stone-500">Saved edited copy</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={editedSrc} alt="Edited" className="w-full rounded-md border border-stone-200" />
          </div>
        )}
      </aside>
    </div>
  );
}

export function ConfirmButton({ action, disabled, faces }: { action: () => Promise<MediaResult>; disabled: boolean; faces: number | null }) {
  const router = useRouter();
  const [checked, setChecked] = useState(false);
  const [msg, setMsg] = useState<MediaResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="max-w-xs space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-left text-sm">
      <label className="flex gap-2">
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} disabled={disabled} />
        <span>I&apos;ve checked the edited copy and the patient can&apos;t be identified from it.</span>
      </label>
      {faces !== null && faces > 0 && <p className="text-xs text-red-700">Faces were detected in this edit.</p>}
      <button
        disabled={disabled || !checked || pending}
        onClick={() => start(async () => { setMsg(await action()); router.refresh(); })}
        className="rounded-md bg-stone-900 px-3 py-1.5 text-white disabled:opacity-40"
      >
        Confirm anonymised
      </button>
      {disabled && <p className="text-xs text-stone-600">Save an edited copy first.</p>}
      {msg && <p className={msg.ok ? "text-green-700" : "text-red-700"}>{msg.message}</p>}
    </div>
  );
}
