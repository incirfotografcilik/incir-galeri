import { CFG } from "./config.js";

// Fotoğraflar Google Drive'da kalır. Tarayıcı küçük resimleri doğrudan Google'dan çeker,
// bu yüzden barındırma tarafında trafik ve kota harcanmaz. Klasör "bağlantıya sahip herkes" ile paylaşılmış olmalı.
export function thumbUrl(id, w = 600) {
  if (CFG.thumbBase) return `${CFG.thumbBase}/${encodeURIComponent(id)}?w=${w}`;
  return `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w${w}`;
}
export function downloadUrl(id) {
  if (CFG.downloadBase) return `${CFG.downloadBase}/${encodeURIComponent(id)}`;
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download`;
}
export function previewUrl(id) {
  if (CFG.previewBase) return `${CFG.previewBase}/${encodeURIComponent(id)}`;
  return `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`;
}
export function folderUrl(id) {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
}

// Drive bağlantısından klasör kimliğini çıkarır (klasör bağlantısı, ?id= veya çıplak kimlik)
export function parseFolderId(input) {
  const s = String(input || "").trim();
  let m = s.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  m = s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{10,}$/.test(s)) return s;
  return null;
}

const collator = new Intl.Collator("tr", { numeric: true, sensitivity: "base" });
export const naturalCompare = (a, b) => collator.compare(a, b);

const FOLDER = "application/vnd.google-apps.folder";

async function listChildren(folderId, apiKey) {
  const out = [];
  let pageToken = "";
  do {
    const p = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id, name, mimeType, size, imageMediaMetadata(width, height, rotation), videoMediaMetadata(width, height))",
      pageSize: "1000",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      key: apiKey,
    });
    if (pageToken) p.set("pageToken", pageToken);
    const res = await fetch(`${CFG.driveApiBase}/files?${p}`);
    if (!res.ok) {
      let msg = `Drive ${res.status}`;
      try { const j = await res.json(); msg = j.error?.message || msg; } catch {}
      if (res.status === 404) msg = "Klasör bulunamadı. Klasörün 'Bağlantıya sahip olan herkes' ile paylaşıldığını kontrol edin.";
      if (res.status === 403) msg = `Drive erişimi reddedildi: ${msg}`;
      throw new Error(msg);
    }
    const j = await res.json();
    out.push(...(j.files || []));
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return out;
}

// Klasörü ve alt klasörlerini (en fazla 3 seviye) gezer. Alt klasör adları panelde bölüm olur.
export async function listFolderTree(rootId, apiKey, onProgress) {
  const files = [];
  const walk = async (id, section, depth) => {
    const items = await listChildren(id, apiKey);
    const folders = items.filter((f) => f.mimeType === FOLDER).sort((a, b) => naturalCompare(a.name, b.name));
    for (const f of items) {
      if (f.mimeType === FOLDER) continue;
      const isImg = /^image\/(jpeg|png|webp|heic|heif|gif|tiff)$/i.test(f.mimeType);
      const isVid = /^video\//i.test(f.mimeType);
      if (!isImg && !isVid) continue; // RAW, PDF, ZIP gibi dosyalar panelde gösterilmez
      const md = f.imageMediaMetadata || f.videoMediaMetadata || {};
      let w = md.width || null, h = md.height || null;
      if (md.rotation === 1 || md.rotation === 3) [w, h] = [h, w];
      files.push({ file_id: f.id, name: f.name, mime: f.mimeType, kind: isVid ? "video" : "foto",
                   section, width: w, height: h, size_bytes: f.size ? Number(f.size) : null });
    }
    onProgress?.(files.length);
    if (depth < 3) for (const f of folders) await walk(f.id, section ? `${section} / ${f.name}` : f.name, depth + 1);
  };
  await walk(rootId, "", 1);
  // Önce kök klasördeki dosyalar, sonra bölümler; her bölümde dosya adına göre doğal sıra (IMG_2 < IMG_10)
  files.sort((a, b) => (a.section === b.section ? naturalCompare(a.name, b.name)
    : a.section === "" ? -1 : b.section === "" ? 1 : naturalCompare(a.section, b.section)));
  files.forEach((f, i) => (f.sort = i));
  return files;
}

export const codeOf = (name) => String(name).replace(/\.[^.]+$/, "");
