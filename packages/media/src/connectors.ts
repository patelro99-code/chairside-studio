import sharp from "sharp";

/**
 * Cloud photo sources behind one adapter interface. Each live provider is a
 * standard OAuth 2.0 authorisation-code flow with offline refresh tokens and
 * read-only scopes. When a provider's client credentials are missing the app
 * uses SandboxPhotoSource, which serves synthetic sample images so the whole
 * import → sanitise → edit → library flow works on the live deployment.
 */

export type ProviderKey = "dropbox" | "google_drive" | "onedrive";

export interface ProviderCredentials {
  clientId: string;
  clientSecret: string;
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number; // epoch ms
  accountLabel?: string;
}

export interface RemoteImage {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  modifiedAt: string | null;
}

export interface ListResult {
  items: RemoteImage[];
  next: string | null;
}

export interface PhotoSource {
  key: ProviderKey | "sandbox";
  label: string;
  authorizeUrl(p: { state: string; redirectUri: string }): string;
  exchangeCode(code: string, redirectUri: string): Promise<TokenSet>;
  refresh(refreshToken: string): Promise<TokenSet>;
  listImages(accessToken: string, cursor?: string | null): Promise<ListResult>;
  download(accessToken: string, id: string): Promise<{ bytes: Uint8Array; mimeType: string }>;
}

export const MAX_IMPORT_BYTES = 30 * 1024 * 1024;
const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|tiff?)$/i;

export class ConnectorError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

type Fetch = typeof fetch;

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    throw new ConnectorError(`${what} failed (${res.status})`, res.status);
  }
  return (await res.json()) as T;
}

async function readCapped(res: Response): Promise<Uint8Array> {
  if (!res.ok || !res.body) throw new ConnectorError(`Download failed (${res.status})`, res.status);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_IMPORT_BYTES) throw new ConnectorError("File is larger than 30 MB.");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMPORT_BYTES) {
      await reader.cancel();
      throw new ConnectorError("File is larger than 30 MB.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function tokenForm(params: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  };
}

function toTokenSet(t: { access_token: string; refresh_token?: string; expires_in?: number }): TokenSet {
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    expiresAt: t.expires_in ? Date.now() + (t.expires_in - 60) * 1000 : undefined,
  };
}

// ---------------------------------------------------------------------------
// Dropbox
// ---------------------------------------------------------------------------

export function dropboxSource(c: ProviderCredentials, f: Fetch = fetch): PhotoSource {
  type Entry = { ".tag": string; id: string; name: string; size?: number; client_modified?: string };
  const mapEntries = (entries: Entry[]) =>
    entries
      .filter((e) => e[".tag"] === "file" && IMAGE_EXT.test(e.name))
      .map((e) => ({ id: e.id, name: e.name, mimeType: mimeFromName(e.name), size: e.size ?? null, modifiedAt: e.client_modified ?? null }));
  return {
    key: "dropbox",
    label: "Dropbox",
    authorizeUrl: ({ state, redirectUri }) =>
      `https://www.dropbox.com/oauth2/authorize?${new URLSearchParams({
        client_id: c.clientId,
        response_type: "code",
        token_access_type: "offline",
        redirect_uri: redirectUri,
        state,
        scope: "files.metadata.read files.content.read account_info.read",
      })}`,
    exchangeCode: async (code, redirectUri) =>
      toTokenSet(
        await json(
          await f("https://api.dropboxapi.com/oauth2/token", tokenForm({ code, grant_type: "authorization_code", redirect_uri: redirectUri, client_id: c.clientId, client_secret: c.clientSecret })),
          "Dropbox token exchange",
        ),
      ),
    refresh: async (refreshToken) => ({
      ...toTokenSet(
        await json(
          await f("https://api.dropboxapi.com/oauth2/token", tokenForm({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: c.clientId, client_secret: c.clientSecret })),
          "Dropbox token refresh",
        ),
      ),
      refreshToken,
    }),
    listImages: async (token, cursor) => {
      const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
      const res = cursor
        ? await f("https://api.dropboxapi.com/2/files/list_folder/continue", { method: "POST", headers, body: JSON.stringify({ cursor }) })
        : await f("https://api.dropboxapi.com/2/files/list_folder", { method: "POST", headers, body: JSON.stringify({ path: "", recursive: true, limit: 200 }) });
      const body = await json<{ entries: Entry[]; cursor: string; has_more: boolean }>(res, "Dropbox listing");
      return { items: mapEntries(body.entries), next: body.has_more ? body.cursor : null };
    },
    download: async (token, id) => {
      const res = await f("https://content.dropboxapi.com/2/files/download", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "Dropbox-API-Arg": JSON.stringify({ path: id }) },
      });
      return { bytes: await readCapped(res), mimeType: "application/octet-stream" };
    },
  };
}

// ---------------------------------------------------------------------------
// Google Drive
// ---------------------------------------------------------------------------

export function googleDriveSource(c: ProviderCredentials, f: Fetch = fetch): PhotoSource {
  return {
    key: "google_drive",
    label: "Google Drive",
    authorizeUrl: ({ state, redirectUri }) =>
      `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: c.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "true",
        // drive.readonly reads the watch folder; drive.file lets us create it.
        scope: "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
        state,
      })}`,
    exchangeCode: async (code, redirectUri) =>
      toTokenSet(
        await json(
          await f("https://oauth2.googleapis.com/token", tokenForm({ code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" })),
          "Google token exchange",
        ),
      ),
    refresh: async (refreshToken) => ({
      ...toTokenSet(
        await json(
          await f("https://oauth2.googleapis.com/token", tokenForm({ refresh_token: refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: "refresh_token" })),
          "Google token refresh",
        ),
      ),
      refreshToken,
    }),
    listImages: async (token, cursor) => {
      const q = new URLSearchParams({
        q: "mimeType contains 'image/' and trashed = false",
        fields: "nextPageToken, files(id, name, mimeType, size, modifiedTime)",
        pageSize: "100",
        orderBy: "modifiedTime desc",
      });
      if (cursor) q.set("pageToken", cursor);
      const body = await json<{ files: Array<{ id: string; name: string; mimeType: string; size?: string; modifiedTime?: string }>; nextPageToken?: string }>(
        await f(`https://www.googleapis.com/drive/v3/files?${q}`, { headers: { authorization: `Bearer ${token}` } }),
        "Google Drive listing",
      );
      return {
        items: body.files.map((x) => ({ id: x.id, name: x.name, mimeType: x.mimeType, size: x.size ? Number(x.size) : null, modifiedAt: x.modifiedTime ?? null })),
        next: body.nextPageToken ?? null,
      };
    },
    download: async (token, id) => {
      if (!/^[\w-]+$/.test(id)) throw new ConnectorError("Invalid file id");
      const res = await f(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { authorization: `Bearer ${token}` } });
      return { bytes: await readCapped(res), mimeType: res.headers.get("content-type") ?? "application/octet-stream" };
    },
  };
}

// ---------------------------------------------------------------------------
// OneDrive (Microsoft Graph)
// ---------------------------------------------------------------------------

export function oneDriveSource(c: ProviderCredentials, f: Fetch = fetch): PhotoSource {
  const AUTH = "https://login.microsoftonline.com/common/oauth2/v2.0";
  // Files.ReadWrite is needed only to create the watch folder; we never write files.
  const SCOPE = "offline_access Files.ReadWrite User.Read";
  type Item = { id: string; name: string; size?: number; lastModifiedDateTime?: string; file?: { mimeType?: string } };
  return {
    key: "onedrive",
    label: "OneDrive",
    authorizeUrl: ({ state, redirectUri }) =>
      `${AUTH}/authorize?${new URLSearchParams({ client_id: c.clientId, response_type: "code", redirect_uri: redirectUri, response_mode: "query", scope: SCOPE, state })}`,
    exchangeCode: async (code, redirectUri) =>
      toTokenSet(
        await json(
          await f(`${AUTH}/token`, tokenForm({ client_id: c.clientId, client_secret: c.clientSecret, code, redirect_uri: redirectUri, grant_type: "authorization_code", scope: SCOPE })),
          "Microsoft token exchange",
        ),
      ),
    refresh: async (refreshToken) =>
      toTokenSet(
        await json(
          await f(`${AUTH}/token`, tokenForm({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: refreshToken, grant_type: "refresh_token", scope: SCOPE })),
          "Microsoft token refresh",
        ),
      ),
    listImages: async (token, cursor) => {
      const url = cursor && cursor.startsWith("https://graph.microsoft.com/") ? cursor : "https://graph.microsoft.com/v1.0/me/drive/special/photos/children?$top=100";
      const body = await json<{ value: Item[]; "@odata.nextLink"?: string }>(
        await f(url, { headers: { authorization: `Bearer ${token}` } }),
        "OneDrive listing",
      );
      return {
        items: body.value
          .filter((i) => i.file && (i.file.mimeType?.startsWith("image/") || IMAGE_EXT.test(i.name)))
          .map((i) => ({ id: i.id, name: i.name, mimeType: i.file?.mimeType ?? mimeFromName(i.name), size: i.size ?? null, modifiedAt: i.lastModifiedDateTime ?? null })),
        next: body["@odata.nextLink"] ?? null,
      };
    },
    download: async (token, id) => {
      if (!/^[\w!.-]+$/.test(id)) throw new ConnectorError("Invalid file id");
      const res = await f(`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(id)}/content`, { headers: { authorization: `Bearer ${token}` } });
      return { bytes: await readCapped(res), mimeType: res.headers.get("content-type") ?? "application/octet-stream" };
    },
  };
}

// ---------------------------------------------------------------------------
// Sandbox
// ---------------------------------------------------------------------------

const SAMPLE_COLOURS = ["#C9A27E", "#E8D6C4", "#B85C5C", "#F2EFEA", "#D9B8A0", "#9E6B5A"];

/** Synthetic "clinical-style" sample images (no real patients), generated on demand. */
export function sandboxSource(label = "Sandbox library"): PhotoSource {
  return {
    key: "sandbox",
    label,
    authorizeUrl: ({ state, redirectUri }) => `${redirectUri}?code=sandbox&state=${encodeURIComponent(state)}`,
    exchangeCode: async () => ({ accessToken: "sandbox", accountLabel: "Sample images (no real patients)" }),
    refresh: async () => ({ accessToken: "sandbox" }),
    listImages: async () => ({
      items: SAMPLE_COLOURS.map((_, i) => ({
        id: `sample-${i + 1}`,
        name: `Sample case ${i + 1}.jpg`,
        mimeType: "image/jpeg",
        size: null,
        modifiedAt: null,
      })),
      next: null,
    }),
    download: async (_token, id) => {
      const i = Math.max(0, Number(id.replace(/\D/g, "")) - 1) % SAMPLE_COLOURS.length;
      return { bytes: await sampleImage(SAMPLE_COLOURS[i], `Sample case ${i + 1}`), mimeType: "image/jpeg" };
    },
  };
}

export async function sampleImage(colour: string, label: string, withFakeGps = false): Promise<Buffer> {
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200">
      <rect width="100%" height="100%" fill="${colour}"/>
      <ellipse cx="800" cy="640" rx="560" ry="250" fill="#ffffff" opacity="0.85"/>
      ${Array.from({ length: 8 }, (_, k) => `<rect x="${330 + k * 120}" y="520" width="100" height="200" rx="40" fill="#fbf8f2" stroke="#d8cfc4" stroke-width="4"/>`).join("")}
      <text x="60" y="1140" font-family="sans-serif" font-size="44" fill="#333">${label} · synthetic sample</text>
    </svg>`,
  );
  let img = sharp(svg).jpeg({ quality: 85 });
  if (withFakeGps) {
    img = img.withExif({ IFD0: { Make: "SandboxCam", Model: "Serial-123456", Software: "Test" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1" } });
  }
  return img.toBuffer();
}

export function mimeFromName(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase();
  return (
    { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif", tif: "image/tiff", tiff: "image/tiff", mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v" }[ext ?? ""] ??
    "application/octet-stream"
  );
}

export interface ConnectorEnv {
  [k: string]: string | undefined;
}

const ENV_KEYS: Record<ProviderKey, [string, string]> = {
  dropbox: ["DROPBOX_CLIENT_ID", "DROPBOX_CLIENT_SECRET"],
  google_drive: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  onedrive: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"],
};

export function providerEnvKeys(p: ProviderKey): [string, string] {
  return ENV_KEYS[p];
}

/** Live adapter when credentials exist, otherwise the sandbox. */
export function resolveSource(p: ProviderKey, env: ConnectorEnv, f: Fetch = fetch): { source: PhotoSource; live: boolean } {
  const [idKey, secretKey] = ENV_KEYS[p];
  const clientId = env[idKey]?.trim();
  const clientSecret = env[secretKey]?.trim();
  if (!clientId || !clientSecret) {
    const label = { dropbox: "Dropbox", google_drive: "Google Drive", onedrive: "OneDrive" }[p];
    return { source: { ...sandboxSource(`${label} (sandbox samples)`), key: "sandbox" }, live: false };
  }
  const make = { dropbox: dropboxSource, google_drive: googleDriveSource, onedrive: oneDriveSource }[p];
  return { source: make({ clientId, clientSecret }, f), live: true };
}
