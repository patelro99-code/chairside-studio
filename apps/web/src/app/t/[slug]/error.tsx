"use client";

/** A treatment page that fails to load. Shown to patients, so it keeps the emergency advice. */
export default function TreatmentPageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main id="main" tabIndex={-1} className="mx-auto max-w-xl px-5 py-16">
      <h1 className="font-display text-4xl font-light">This page did not load</h1>
      <p className="mt-4 leading-relaxed text-slate">If you were sending an enquiry, it may not have been sent. Please try again, or call the practice.</p>
      <p className="mt-4 leading-relaxed text-ink">
        Out of hours, call NHS{" "}
        <a href="tel:111" className="font-semibold underline underline-offset-4">
          111
        </a>
        . If you have difficulty breathing or swallowing, call{" "}
        <a href="tel:999" className="font-semibold underline underline-offset-4">
          999
        </a>
        .
      </p>
      <button type="button" onClick={reset} className="mt-8 min-h-12 rounded-full bg-ink px-8 py-3 font-semibold text-surface">
        Try again
      </button>
    </main>
  );
}
