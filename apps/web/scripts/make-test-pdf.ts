/**
 * Generate a small synthetic "UCL seminar" PDF for testing uploads.
 * The content is invented test text, not clinical guidance.
 *
 *   pnpm --filter web make:test-pdf     -> apps/web/test-ucl-seminar.pdf
 */
import { writeFileSync } from "node:fs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const PAGES: { title: string; lines: string[] }[] = [
  {
    title: "TEST SEMINAR - Dental implants: what patients ask",
    lines: [
      "Synthetic test document for Chairside Studio. Not clinical guidance.",
      "A dental implant is a small titanium post placed in the jaw bone.",
      "Osseointegration is the process of bone bonding to the implant surface.",
      "In this test document, osseointegration typically takes three to six months.",
    ],
  },
  {
    title: "Aftercare in the first week",
    lines: [
      "Patients are advised to eat soft foods for the first few days.",
      "Gentle rinsing with warm salt water can help keep the area clean.",
      "Smoking slows healing and increases the risk of implant failure.",
    ],
  },
  {
    title: "Long-term maintenance",
    lines: [
      "Implants need regular cleaning, just like natural teeth.",
      "Interdental brushes help clean around the implant crown.",
      "Regular reviews allow early detection of peri-implant inflammation.",
    ],
  },
];

async function main() {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Test UCL seminar - implants");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  for (const p of PAGES) {
    const page = pdf.addPage([595.28, 841.89]); // A4
    page.drawText(p.title, { x: 56, y: 770, size: 16, font: bold, color: rgb(0.06, 0.3, 0.36) });
    p.lines.forEach((line, i) => page.drawText(line, { x: 56, y: 730 - i * 22, size: 12, font }));
  }

  writeFileSync("test-ucl-seminar.pdf", await pdf.save());
  console.log("✔ Wrote apps/web/test-ucl-seminar.pdf (3 pages)");
}

main();
