import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const sans = localFont({ src: "../fonts/Inter.woff2", variable: "--font-inter", display: "swap", weight: "100 900" });
const display = localFont({
  src: [
    { path: "../fonts/Cormorant-300.woff2", weight: "300", style: "normal" },
    { path: "../fonts/Cormorant-400.woff2", weight: "400", style: "normal" },
  ],
  variable: "--font-cormorant",
  display: "swap",
});
// Used in a few places only, so not preloaded on every page.
const displayExtra = localFont({
  src: [
    { path: "../fonts/Cormorant-500.woff2", weight: "500", style: "normal" },
    { path: "../fonts/Cormorant-400-italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-cormorant-extra",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "Arc",
  description: "Posts, videos, leaflets and treatment pages for dental practices, with wording checked against a list of GDC and ASA rules.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className={`${sans.variable} ${display.variable} ${displayExtra.variable}`}>
      <body className="min-h-screen bg-surface font-sans text-ink antialiased">
        <p className="old-browser-note">This page needs a newer web browser to look right. Please update your browser.</p>
        {children}
      </body>
    </html>
  );
}
