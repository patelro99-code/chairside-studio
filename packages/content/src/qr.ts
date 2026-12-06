import { randomBytes } from "node:crypto";
import QRCode from "qrcode";
import { contrastBetween } from "./theme";

/**
 * Branded QR codes. Brand colour is used for the modules only when it keeps
 * strong contrast on a light background (≥ 4.5:1) so phone cameras scan it;
 * otherwise falls back to near-black. Error correction "Q" leaves room for wear on print.
 */
export function qrColours(brandDark: string, light = "#FFFFFF"): { dark: string; light: string; branded: boolean } {
  if (contrastBetween(brandDark, light) >= 4.5) return { dark: brandDark, light, branded: true };
  return { dark: "#111111", light, branded: false };
}

export async function qrSvg(url: string, brandDark: string): Promise<string> {
  const c = qrColours(brandDark);
  return QRCode.toString(url, { type: "svg", errorCorrectionLevel: "Q", margin: 4, color: { dark: c.dark, light: c.light } });
}

export async function qrPng(url: string, brandDark: string, size = 1024): Promise<Buffer> {
  const c = qrColours(brandDark);
  return QRCode.toBuffer(url, { type: "png", errorCorrectionLevel: "Q", margin: 4, width: size, color: { dark: c.dark, light: c.light } });
}

const ALPHABET = "23456789abcdefghijkmnpqrstuvwxyz"; // no 0/o/1/l confusion

export function newSlug(length = 7): string {
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export function isSlug(s: string): boolean {
  return /^[23456789a-km-np-z]{5,12}$/.test(s);
}

/** Destination must be http(s) and not our own short-link space (no loops). */
export function validDestination(raw: string, ownHost?: string): string | null {
  try {
    const u = new URL(raw.trim().startsWith("http") ? raw.trim() : `https://${raw.trim()}`);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    if (ownHost && u.host === ownHost && u.pathname.startsWith("/l/")) return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function withUtm(dest: string, p: { source: string; medium: string; campaign: string }): string {
  const u = new URL(dest);
  if (!u.searchParams.has("utm_source")) u.searchParams.set("utm_source", p.source);
  if (!u.searchParams.has("utm_medium")) u.searchParams.set("utm_medium", p.medium);
  if (!u.searchParams.has("utm_campaign")) u.searchParams.set("utm_campaign", p.campaign);
  return u.toString();
}
