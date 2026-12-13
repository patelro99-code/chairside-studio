import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const sans = localFont({ src: "../fonts/DMSans.ttf", variable: "--font-dm-sans", display: "swap", weight: "300 800" });
const display = localFont({ src: "../fonts/Bricolage.woff2", variable: "--font-bricolage", display: "swap", weight: "200 800" });

export const metadata: Metadata = {
  title: "Arc",
  description: "Reels, testimonials and patient content that bring private patients to your dental practice, with GDC and ASA checks built in.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className={`${sans.variable} ${display.variable}`}>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
