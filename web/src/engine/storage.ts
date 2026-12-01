/** A key-value store in IndexedDB: where her mind lives between visits (typed arrays are kept as they are). */
const DB = 'qualia';
const STORE = 'mind';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('could not open the database'));
  });
}

let db: Promise<IDBDatabase> | null = null;

function run<T>(mode: IDBTransactionMode, request: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  db ??= open();
  return db.then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const r = request(d.transaction(STORE, mode).objectStore(STORE));
        r.onsuccess = () => resolve(r.result as T);
        r.onerror = () => reject(r.error ?? new Error('storage failed'));
      }),
  );
}

export async function load<T>(key: string): Promise<T | null> {
  try {
    return (await run<T | undefined>('readonly', (s) => s.get(key))) ?? null;
  } catch (err) {
    console.warn(`could not load ${key}`, err);
    return null;
  }
}

export async function save(key: string, value: unknown): Promise<void> {
  try {
    await run('readwrite', (s) => s.put(value, key));
  } catch (err) {
    console.warn(`could not save ${key}`, err);
  }
}
