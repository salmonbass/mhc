import { useEffect, useState } from 'react';

export interface ImportedThemeAsset {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  createdAtMs: number;
  blob: Blob;
}

export interface ImportedThemeAssetMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  createdAtMs: number;
}

const DB_NAME = 'mhc_custom_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'assets';
const ASSETS_EVENT = 'mhc:custom-media-changed';

const MAX_IMAGE_BYTES = 18 * 1024 * 1024; // 18 MB per asset

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open custom media storage.'));
  });
}

function notifyAssetsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ASSETS_EVENT));
  }
}

function measureImageDimensions(blob: Blob): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    let settled = false;
    const finish = (dims: { width?: number; height?: number }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(dims);
    };
    const timer = window.setTimeout(() => finish({}), 2500);
    img.onload = () => finish({ width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
    img.onerror = () => finish({});
    img.src = url;
  });
}

export function formatAssetBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function saveImportedImageFile(file: File): Promise<ImportedThemeAssetMeta> {
  const lowerName = file.name.toLowerCase();
  const hasImageExt = /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(lowerName);
  if (!file.type.startsWith('image/') && !hasImageExt) {
    throw new Error('Please choose an image file (PNG, JPG, WebP, GIF, or AVIF).');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Image is larger than 18 MB. Try a slightly smaller file.');
  }
  const dims = await measureImageDimensions(file);
  const id = `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const record: ImportedThemeAsset = {
    id,
    name: file.name.slice(0, 120) || 'Custom Image',
    mimeType: file.type || 'image/png',
    sizeBytes: file.size,
    width: dims.width,
    height: dims.height,
    createdAtMs: Date.now(),
    blob: file,
  };
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Could not save image.'));
  });
  notifyAssetsChanged();
  const { blob: _blob, ...meta } = record;
  return meta;
}

export async function saveImportedImageDataUrl(dataUrl: string, name = 'Imported Theme Image'): Promise<ImportedThemeAssetMeta> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) {
    throw new Error('Embedded image data is invalid.');
  }
  const dims = await measureImageDimensions(blob);
  const id = `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const record: ImportedThemeAsset = {
    id,
    name: name.slice(0, 120),
    mimeType: blob.type,
    sizeBytes: blob.size,
    width: dims.width,
    height: dims.height,
    createdAtMs: Date.now(),
    blob,
  };
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Could not import image.'));
  });
  notifyAssetsChanged();
  const { blob: _blob, ...meta } = record;
  return meta;
}

export async function listImportedImageAssets(): Promise<ImportedThemeAsset[]> {
  try {
    const db = await openMediaDb();
    const list = await new Promise<ImportedThemeAsset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as ImportedThemeAsset[]) || []);
      req.onerror = () => reject(req.error);
    });
    return list.sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch {
    return [];
  }
}

export async function getImportedImageAsset(id: string): Promise<ImportedThemeAsset | null> {
  if (!id) return null;
  try {
    const db = await openMediaDb();
    return await new Promise<ImportedThemeAsset | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as ImportedThemeAsset | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteImportedImageAsset(id: string): Promise<void> {
  if (!id) return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    notifyAssetsChanged();
  } catch {
    // Ignore delete failures
  }
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('Failed to read image data.'));
    reader.readAsDataURL(blob);
  });
}

export function useImportedImageAssets(): Array<ImportedThemeAssetMeta & { previewUrl: string }> {
  const [items, setItems] = useState<Array<ImportedThemeAssetMeta & { previewUrl: string }>>([]);

  useEffect(() => {
    let active = true;
    const createdUrls: string[] = [];

    const load = async () => {
      const records = await listImportedImageAssets();
      if (!active) return;
      const mapped = records.map(({ blob, ...meta }) => {
        const previewUrl = URL.createObjectURL(blob);
        createdUrls.push(previewUrl);
        return { ...meta, previewUrl };
      });
      setItems((prev) => {
        for (const p of prev) URL.revokeObjectURL(p.previewUrl);
        return mapped;
      });
    };

    void load();
    const onChanged = () => void load();
    window.addEventListener(ASSETS_EVENT, onChanged);
    return () => {
      active = false;
      window.removeEventListener(ASSETS_EVENT, onChanged);
      for (const u of createdUrls) URL.revokeObjectURL(u);
    };
  }, []);

  return items;
}

export function useResolvedBackgroundSrc(sourceType: 'none' | 'asset' | 'url', assetId: string, externalUrl: string): string {
  const [resolvedUrl, setResolvedUrl] = useState('');

  useEffect(() => {
    if (sourceType === 'url') {
      setResolvedUrl(externalUrl.trim());
      return;
    }
    if (sourceType !== 'asset' || !assetId) {
      setResolvedUrl('');
      return;
    }

    let cancelled = false;
    let objectUrl = '';

    const load = async () => {
      const rec = await getImportedImageAsset(assetId);
      if (cancelled) return;
      if (rec?.blob) {
        objectUrl = URL.createObjectURL(rec.blob);
        setResolvedUrl(objectUrl);
      } else {
        setResolvedUrl('');
      }
    };

    void load();
    const onChanged = () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = '';
      }
      void load();
    };
    window.addEventListener(ASSETS_EVENT, onChanged);

    return () => {
      cancelled = true;
      window.removeEventListener(ASSETS_EVENT, onChanged);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assetId, externalUrl, sourceType]);

  return resolvedUrl;
}
