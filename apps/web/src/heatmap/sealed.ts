/**
 * Answers that may only stay on this device encrypted: CoinGecko's. Each is sealed with AES-GCM under
 * a key that is made here, kept in IndexedDB and cannot be exported. Where the browser offers no
 * encryption (a page opened over plain http from another device) nothing is kept.
 */

import type { FeedCache, Stored } from './feeds.ts';

const DB_NAME = 'quantterminal-sealed';
const ANSWERS = 'answers';
const KEYS = 'keys';
const KEY_ID = 'aes-gcm';

export interface Sealed {
  at: number;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

export const makeKey = (): Promise<CryptoKey> => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

/** What an answer is bound to, so that neither its name nor its time can be exchanged. */
const label = (name: string, at: number) => new TextEncoder().encode(`${name}@${at}`);

export async function seal(key: CryptoKey, name: string, { at, value }: Stored): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(name, at) }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { at, iv, data };
}

export async function unseal(key: CryptoKey, name: string, { at, iv, data }: Sealed): Promise<Stored> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: label(name, at) }, key, data);
  return { at, value: JSON.parse(new TextDecoder().decode(plain)) as unknown };
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

/** A cache that can also drop what has grown too old. */
export interface ExpiringCache extends FeedCache {
  /** Deletes every answer whose time `keep` turns down. */
  sweep(keep: (at: number) => boolean): Promise<void>;
}

export function sealedCache(): ExpiringCache {
  let database: Promise<IDBDatabase> | null = null;
  const store = async (name: string, mode: IDBTransactionMode) => {
    database ??= (async () => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(ANSWERS);
        request.result.createObjectStore(KEYS);
      };
      return settled(request);
    })();
    return (await database).transaction(name, mode).objectStore(name);
  };
  const storedKey = async () => (await settled((await store(KEYS, 'readonly')).get(KEY_ID))) as CryptoKey | undefined;
  let pending: Promise<CryptoKey> | null = null;
  const key = () =>
    (pending ??= (async () => {
      const known = await storedKey();
      if (known !== undefined) return known;
      const made = await makeKey();
      try {
        await settled((await store(KEYS, 'readwrite')).add(made, KEY_ID));
        return made;
      } catch {
        // Another tab was first: both use its key.
        return (await storedKey()) ?? made;
      }
    })());
  return {
    get: async (name) => {
      const sealed = (await settled((await store(ANSWERS, 'readonly')).get(name))) as Sealed | undefined;
      return sealed === undefined ? null : unseal(await key(), name, sealed);
    },
    set: async (name, stored) => {
      const sealed = await seal(await key(), name, stored);
      await settled((await store(ANSWERS, 'readwrite')).put(sealed, name));
    },
    delete: async (name) => {
      await settled((await store(ANSWERS, 'readwrite')).delete(name));
    },
    sweep: async (keep) => {
      const request = (await store(ANSWERS, 'readwrite')).openCursor();
      await new Promise<void>((resolve, reject) => {
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
        request.onsuccess = () => {
          const cursor = request.result;
          if (cursor === null) return resolve();
          if (!keep((cursor.value as Sealed).at)) cursor.delete();
          cursor.continue();
        };
      });
    },
  };
}
