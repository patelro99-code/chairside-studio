import { ConnectorError, MAX_IMPORT_BYTES, mimeFromName, type ProviderKey } from "./connectors";

/**
 * Watch Folder operations. Each practice designates ONE folder; listing is
 * always scoped to that folder id (never recursive, never the drive root
 * except to let the user pick or create the folder during setup).
 */

export const DEFAULT_WATCH_FOLDER = "Chairside Studio - Consented Cases";

export interface RemoteFolder {
  id: string;
  name: string;
}

export interface WatchedFile {
  id: string;
  name: string;
  size: number | null;
  createdAt: string | null;
  /** Provider revision (Dropbox rev, Drive md5, OneDrive cTag); used to tell an edit from a re-delivery. */
  rev?: string | null;
  mimeType?: string | null;
}

export interface WatchOps {
  listTopFolders(token: string): Promise<RemoteFolder[]>;
  /** Direct child folders, for browsing in the Master Console. */
  listSubfolders(token: string, folderId: string): Promise<RemoteFolder[]>;
  createFolder(token: string, name: string): Promise<RemoteFolder>;
  /** New files in the folder since `cursor`, plus the cursor to store for next time. */
  listNewFiles(token: string, folderId: string, cursor: string | null): Promise<{ files: WatchedFile[]; cursor: string | null }>;
}

type Fetch = typeof fetch;

async function j<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new ConnectorError(`${what} failed (${res.status})`, res.status);
  return (await res.json()) as T;
}

const IMAGE = /\.(jpe?g|png|heic|heif|webp|tiff?)$/i;
const VIDEO = /\.(mp4|mov|m4v)$/i;
const MEDIA = /\.(jpe?g|png|heic|heif|webp|tiff?|mp4|mov|m4v)$/i;

export type MediaType = "photo" | "video";

/** Photo or video from the file name / MIME type; null for anything else. */
export function mediaTypeOf(name: string, mime?: string | null): MediaType | null {
  if (mime?.startsWith("image/") || IMAGE.test(name)) return "photo";
  if (mime?.startsWith("video/") || VIDEO.test(name)) return "video";
  return null;
}

const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/** Files worth ingesting: photos 10 KB–30 MB, short clips up to 500 MB; never hidden files. */
export function isWatchableMedia(name: string, size: number | null, mime?: string | null): boolean {
  if (name.startsWith(".")) return false;
  const t = mediaTypeOf(name, mime);
  if (!t) return false;
  if (size === null) return true;
  return t === "photo" ? size > 10_000 && size <= 30 * 1024 * 1024 : size > 10_000 && size <= MAX_VIDEO_BYTES;
}

export function dropboxWatch(f: Fetch = fetch): WatchOps {
  const H = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
  type Entry = { ".tag": string; id: string; name: string; path_display?: string; size?: number; server_modified?: string; rev?: string };
  return {
    async listTopFolders(t) {
      const b = await j<{ entries: Entry[] }>(await f("https://api.dropboxapi.com/2/files/list_folder", { method: "POST", headers: H(t), body: JSON.stringify({ path: "", recursive: false, limit: 200 }) }), "Dropbox folders");
      return b.entries.filter((e) => e[".tag"] === "folder").map((e) => ({ id: e.id, name: e.path_display ?? e.name }));
    },
    async listSubfolders(t, folderId) {
      if (!/^id:[\w-]+$/.test(folderId)) throw new ConnectorError("Invalid folder id");
      const b = await j<{ entries: Entry[] }>(await f("https://api.dropboxapi.com/2/files/list_folder", { method: "POST", headers: H(t), body: JSON.stringify({ path: folderId, recursive: false, limit: 200 }) }), "Dropbox folders");
      return b.entries.filter((e) => e[".tag"] === "folder").map((e) => ({ id: e.id, name: e.path_display ?? e.name }));
    },
    async createFolder(t, name) {
      const path = `/${name.replace(/^\/+/, "")}`;
      const res = await f("https://api.dropboxapi.com/2/files/create_folder_v2", { method: "POST", headers: H(t), body: JSON.stringify({ path, autorename: false }) });
      if (res.status === 409) {
        const m = await j<Entry>(await f("https://api.dropboxapi.com/2/files/get_metadata", { method: "POST", headers: H(t), body: JSON.stringify({ path }) }), "Dropbox folder lookup");
        return { id: m.id, name: m.path_display ?? path };
      }
      const b = await j<{ metadata: Entry }>(res, "Dropbox create folder");
      return { id: b.metadata.id, name: b.metadata.path_display ?? path };
    },
    async listNewFiles(t, folderId, cursor) {
      // Dropbox cursors return only changes since the last call, scoped to this folder.
      const res = cursor
        ? await f("https://api.dropboxapi.com/2/files/list_folder/continue", { method: "POST", headers: H(t), body: JSON.stringify({ cursor }) })
        : await f("https://api.dropboxapi.com/2/files/list_folder", { method: "POST", headers: H(t), body: JSON.stringify({ path: folderId, recursive: false, limit: 200 }) });
      const b = await j<{ entries: Entry[]; cursor: string }>(res, "Dropbox watch folder");
      return {
        files: b.entries
          .filter((e) => e[".tag"] === "file" && MEDIA.test(e.name))
          .map((e) => ({ id: e.id, name: e.name, size: e.size ?? null, createdAt: e.server_modified ?? null, rev: e.rev ?? null, mimeType: mimeFromName(e.name) })),
        cursor: b.cursor,
      };
    },
  };
}

export function googleDriveWatch(f: Fetch = fetch): WatchOps {
  const H = (t: string) => ({ authorization: `Bearer ${t}` });
  const FOLDER = "application/vnd.google-apps.folder";
  return {
    async listTopFolders(t) {
      const q = new URLSearchParams({ q: `mimeType = '${FOLDER}' and 'root' in parents and trashed = false`, fields: "files(id, name)", pageSize: "200", orderBy: "name" });
      const b = await j<{ files: RemoteFolder[] }>(await f(`https://www.googleapis.com/drive/v3/files?${q}`, { headers: H(t) }), "Google Drive folders");
      return b.files;
    },
    async listSubfolders(t, folderId) {
      if (!/^[\w-]+$/.test(folderId)) throw new ConnectorError("Invalid folder id");
      const q = new URLSearchParams({ q: `mimeType = '${FOLDER}' and '${folderId}' in parents and trashed = false`, fields: "files(id, name)", pageSize: "200", orderBy: "name" });
      const b = await j<{ files: RemoteFolder[] }>(await f(`https://www.googleapis.com/drive/v3/files?${q}`, { headers: H(t) }), "Google Drive folders");
      return b.files;
    },
    async createFolder(t, name) {
      const existing = (await this.listTopFolders(t)).find((x) => x.name === name);
      if (existing) return existing;
      const b = await j<RemoteFolder>(
        await f("https://www.googleapis.com/drive/v3/files?fields=id,name", { method: "POST", headers: { ...H(t), "content-type": "application/json" }, body: JSON.stringify({ name, mimeType: FOLDER }) }),
        "Google Drive create folder",
      );
      return b;
    },
    async listNewFiles(t, folderId, cursor) {
      if (!/^[\w-]+$/.test(folderId)) throw new ConnectorError("Invalid folder id");
      const since = cursor && !Number.isNaN(Date.parse(cursor)) ? ` and createdTime > '${new Date(cursor).toISOString()}'` : "";
      const q = new URLSearchParams({
        q: `'${folderId}' in parents and (mimeType contains 'image/' or mimeType contains 'video/') and trashed = false${since}`,
        fields: "files(id, name, size, createdTime, mimeType, md5Checksum)",
        pageSize: "50",
        orderBy: "createdTime",
      });
      const b = await j<{ files: Array<{ id: string; name: string; size?: string; createdTime?: string; mimeType?: string; md5Checksum?: string }> }>(
        await f(`https://www.googleapis.com/drive/v3/files?${q}`, { headers: H(t) }),
        "Google Drive watch folder",
      );
      const files = b.files.map((x) => ({ id: x.id, name: x.name, size: x.size ? Number(x.size) : null, createdAt: x.createdTime ?? null, rev: x.md5Checksum ?? null, mimeType: x.mimeType ?? null }));
      return { files, cursor: files.at(-1)?.createdAt ?? cursor };
    },
  };
}

export function oneDriveWatch(f: Fetch = fetch): WatchOps {
  const H = (t: string) => ({ authorization: `Bearer ${t}` });
  type Item = { id: string; name: string; size?: number; createdDateTime?: string; cTag?: string; folder?: unknown; file?: { mimeType?: string } };
  return {
    async listTopFolders(t) {
      const b = await j<{ value: Item[] }>(await f("https://graph.microsoft.com/v1.0/me/drive/root/children?$top=200&$select=id,name,folder", { headers: H(t) }), "OneDrive folders");
      return b.value.filter((i) => i.folder).map((i) => ({ id: i.id, name: i.name }));
    },
    async listSubfolders(t, folderId) {
      if (!/^[\w!.-]+$/.test(folderId)) throw new ConnectorError("Invalid folder id");
      const b = await j<{ value: Item[] }>(await f(`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folderId)}/children?$top=200&$select=id,name,folder`, { headers: H(t) }), "OneDrive folders");
      return b.value.filter((i) => i.folder).map((i) => ({ id: i.id, name: i.name }));
    },
    async createFolder(t, name) {
      const res = await f("https://graph.microsoft.com/v1.0/me/drive/root/children", {
        method: "POST",
        headers: { ...H(t), "content-type": "application/json" },
        body: JSON.stringify({ name, folder: {}, "@microsoft.graph.conflictBehavior": "fail" }),
      });
      if (res.status === 409) {
        const m = await j<Item>(await f(`https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(name)}`, { headers: H(t) }), "OneDrive folder lookup");
        return { id: m.id, name: m.name };
      }
      const b = await j<Item>(res, "OneDrive create folder");
      return { id: b.id, name: b.name };
    },
    async listNewFiles(t, folderId, cursor) {
      if (!/^[\w!.-]+$/.test(folderId)) throw new ConnectorError("Invalid folder id");
      const b = await j<{ value: Item[] }>(
        await f(`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folderId)}/children?$top=200&$orderby=createdDateTime&$select=id,name,size,createdDateTime,file,cTag`, { headers: H(t) }),
        "OneDrive watch folder",
      );
      const since = cursor ? Date.parse(cursor) : 0;
      const files = b.value
        .filter((i) => i.file && mediaTypeOf(i.name, i.file.mimeType) && (!since || Date.parse(i.createdDateTime ?? "") > since))
        .map((i) => ({ id: i.id, name: i.name, size: i.size ?? null, createdAt: i.createdDateTime ?? null, rev: i.cTag ?? null, mimeType: i.file?.mimeType ?? null }));
      return { files, cursor: files.at(-1)?.createdAt ?? cursor };
    },
  };
}

/** Sandbox: one pretend folder that never has files of its own; the "simulate drop" button injects samples. */
export function sandboxWatch(): WatchOps {
  return {
    listTopFolders: async () => [
      { id: "sandbox-folder", name: `/${DEFAULT_WATCH_FOLDER} (sandbox)` },
      { id: "sandbox-team", name: "/Team & Lifestyle (sandbox)" },
    ],
    listSubfolders: async (_t, id) =>
      id === "sandbox-folder"
        ? [
            { id: "sandbox-folder/bonding", name: `/${DEFAULT_WATCH_FOLDER}/Composite bonding (sandbox)` },
            { id: "sandbox-folder/implants", name: `/${DEFAULT_WATCH_FOLDER}/Full-arch implants (sandbox)` },
          ]
        : [],
    createFolder: async (_t, name) => ({ id: "sandbox-folder", name: `/${name} (sandbox)` }),
    listNewFiles: async (_t, _id, cursor) => ({ files: [], cursor }),
  };
}

export function watchOps(provider: ProviderKey, live: boolean, f: Fetch = fetch): WatchOps {
  if (!live) return sandboxWatch();
  return { dropbox: dropboxWatch, google_drive: googleDriveWatch, onedrive: oneDriveWatch }[provider](f);
}

export { MAX_IMPORT_BYTES, mimeFromName };
