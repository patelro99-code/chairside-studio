import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chairside Studio",
  description: "Evidence-based patient education and marketing for dental practices.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
