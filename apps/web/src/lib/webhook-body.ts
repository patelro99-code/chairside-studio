/** Read a webhook body as text with a hard size cap (providers send tiny payloads). */
export async function readCappedText(req: Request, maxBytes = 256 * 1024): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return null;
  const buf = await req.arrayBuffer();
  if (buf.byteLength > maxBytes) return null;
  return new TextDecoder().decode(buf);
}
