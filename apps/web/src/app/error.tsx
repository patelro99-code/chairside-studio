"use client";

/** Any screen that fails to load, other than the public treatment pages, which have their own. */
export default function PageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto max-w-xl px-6 py-24">
      <h1 className="font-display text-4xl font-light">Something went wrong</h1>
      <p className="mt-4 leading-relaxed text-slate">This page did not load. Your last change may not have been saved, so please check it after you try again.</p>
      <button type="button" onClick={reset} className="mt-8 min-h-12 rounded-full bg-ink px-8 py-3 font-semibold text-surface">
        Try again
      </button>
    </main>
  );
}
