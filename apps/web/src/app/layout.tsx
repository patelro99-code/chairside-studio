import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const sans = localFont({ src: "../fonts/DMSans.ttf", variable: "--font-dm-sans", display: "swap", weight: "300 800" });

export const metadata: Metadata = {
  title: "Chairside Studio",
  description: "Evidence-based patient education and marketing for dental practices.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className={sans.variable}>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
