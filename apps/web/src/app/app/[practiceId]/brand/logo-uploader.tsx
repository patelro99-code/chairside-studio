"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { setLogo } from "./actions";

const LABELS = { primary: "Primary logo", light: "Light version", dark: "Dark version", icon: "Icon / favicon" } as const;
const TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" };

export function LogoUploader({
  practiceId,
  slot,
  currentUrl,
  canEdit,
}: {
  practiceId: string;
  slot: keyof typeof LABELS;
  currentUrl: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);

  async function onFile(file: File) {
    const ext = TYPES[file.type];
    if (!ext) return setStatus("Use PNG, JPG, WebP or SVG.");
    if (file.size > 10 * 1024 * 1024) return setStatus("Logos must be under 10 MB.");
    setStatus("Uploading…");
    const path = `${practiceId}/logo-${slot}-${Date.now()}.${ext}`;
    const { error } = await createBrowserSupabase()
      .storage.from("brand-assets")
      .upload(path, file, { contentType: file.type, upsert: false });
    if (error) return setStatus(error.message);
    const r = await setLogo(practiceId, { slot, path });
    setStatus(r.ok ? null : r.message);
    router.refresh();
  }

  return (
    <div className="rounded-lg border border-stone-200 bg-white p-3">
      <p className="text-xs font-medium text-stone-600">{LABELS[slot]}</p>
      <div
        className={`mt-2 flex h-20 items-center justify-center rounded ${slot === "light" ? "bg-stone-800" : "bg-stone-50"}`}
      >
        {currentUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={currentUrl} alt={LABELS[slot]} className="max-h-16 max-w-full object-contain" />
        ) : (
          <span className="text-xs text-stone-400">none</span>
        )}
      </div>
      {canEdit && (
        <label className="mt-2 block cursor-pointer text-center text-xs text-brand underline">
          {currentUrl ? "Replace" : "Upload"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
          />
        </label>
      )}
      {status && <p className="mt-1 text-xs text-red-700">{status}</p>}
    </div>
  );
}
