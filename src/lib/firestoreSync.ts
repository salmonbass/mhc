import type { MutableRefObject } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';

export const toMillis = (val: unknown, fallback = 0): number => {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return fallback;
};

export function subscribeUserCollection<T extends { updatedAtMs: number }>({
  collectionPath,
  uid,
  mapDoc,
  loadLocal,
  clearLocal,
  sanitizeItem,
  getKey,
  toCreateDoc,
  migratedUidRef,
  onEntries,
  onLoading,
}: {
  collectionPath: string;
  uid: string;
  mapDoc: (data: Record<string, unknown>, uid: string, pendingFallbackMs: number) => T;
  loadLocal: () => T[];
  clearLocal: () => void;
  sanitizeItem: (item: T, uid: string) => T;
  getKey: (item: T) => string;
  toCreateDoc: (item: T, uid: string) => DocumentData;
  migratedUidRef: MutableRefObject<string | null>;
  onEntries: (items: T[]) => void;
  onLoading: (loading: boolean) => void;
}): () => void {
  onLoading(true);
  return onSnapshot(
    query(collection(db, collectionPath), where('ownerId', '==', uid)),
    async (snapshot) => {
      let maxServerMs = Date.now();
      for (const docSnap of snapshot.docs) {
        if (!docSnap.metadata.hasPendingWrites) {
          const ts = toMillis(docSnap.data({ serverTimestamps: 'estimate' }).updatedAt, 0);
          if (ts > maxServerMs) maxServerMs = ts;
        }
      }
      const cloudEntries = snapshot.docs.map((docSnap) =>
        mapDoc(
          docSnap.data({ serverTimestamps: 'estimate' }),
          uid,
          docSnap.metadata.hasPendingWrites ? maxServerMs + 1 : 0
        )
      );

      if (migratedUidRef.current !== uid) {
        migratedUidRef.current = uid;
        const localGuest = loadLocal();
        if (localGuest.length > 0) {
          const existingKeys = new Set(cloudEntries.map(getKey));
          const toMigrate = localGuest.filter((item) => !existingKeys.has(getKey(item)));
          if (toMigrate.length > 0) {
            try {
              for (let i = 0; i < toMigrate.length; i += 400) {
                const batch = writeBatch(db);
                for (const item of toMigrate.slice(i, i + 400)) {
                  const clean = sanitizeItem(item, uid);
                  batch.set(doc(db, collectionPath, getKey(clean)), toCreateDoc(clean, uid));
                }
                await batch.commit();
              }
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, collectionPath);
            }
          }
          clearLocal();
        }
      }

      cloudEntries.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onEntries(cloudEntries);
      onLoading(false);
    },
    (error) => {
      onLoading(false);
      handleFirestoreError(error, OperationType.LIST, collectionPath);
    }
  );
}

export async function writeCloudDoc(
  collectionPath: string,
  docId: string,
  exists: boolean,
  createPayload: DocumentData,
  updatePayload: DocumentData
): Promise<void> {
  const path = `${collectionPath}/${docId}`;
  const docRef = doc(db, collectionPath, docId);
  try {
    if (!exists) await setDoc(docRef, createPayload);
    else await updateDoc(docRef, updatePayload);
  } catch (err) {
    handleFirestoreError(err, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateCloudFields(
  collectionPath: string,
  docId: string,
  fields: DocumentData
): Promise<void> {
  const path = `${collectionPath}/${docId}`;
  try {
    await updateDoc(doc(db, collectionPath, docId), { ...fields, updatedAt: serverTimestamp() });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCloudDoc(collectionPath: string, docId: string): Promise<void> {
  const path = `${collectionPath}/${docId}`;
  try {
    await deleteDoc(doc(db, collectionPath, docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function batchWriteCloudDocs<T>(
  collectionPath: string,
  items: T[],
  getId: (item: T) => string,
  hasExisting: (item: T) => boolean,
  toCreateDoc: (item: T) => DocumentData,
  toUpdateDoc: (item: T) => DocumentData
): Promise<void> {
  try {
    for (let i = 0; i < items.length; i += 400) {
      const batch = writeBatch(db);
      for (const item of items.slice(i, i + 400)) {
        const ref = doc(db, collectionPath, getId(item));
        if (!hasExisting(item)) batch.set(ref, toCreateDoc(item));
        else batch.update(ref, toUpdateDoc(item));
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, collectionPath);
  }
}
