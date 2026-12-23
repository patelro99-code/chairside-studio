"use client";

/** The last resort, when the page shell itself fails. Styles are written in place because the stylesheet may be missing. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en-GB">
      <body style={{ margin: 0, padding: "4rem 1.5rem", background: "#faf7f1", color: "#1b2533", fontFamily: "system-ui, sans-serif", lineHeight: 1.6 }}>
        <title>Something went wrong</title>
        <main style={{ maxWidth: "36rem", margin: "0 auto" }}>
          <h1 style={{ fontWeight: 400 }}>Something went wrong</h1>
          <p>This page did not load. Please try again.</p>
          <button type="button" onClick={reset} style={{ minHeight: "3rem", padding: "0.75rem 2rem", border: 0, borderRadius: "2rem", background: "#1b2533", color: "#faf7f1", font: "inherit", cursor: "pointer" }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
