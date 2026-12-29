import { loadOfflineCache, saveOfflineCache } from './offline';

const memoryStore = new Map<string, unknown>();

export function getMemoryCache<T>(key: string): T | null {
  return (memoryStore.get(key) as T | undefined) ?? null;
}

export function setMemoryCache<T>(key: string, value: T): void {
  memoryStore.set(key, value);
}

export function invalidateMemoryCache(...keys: string[]): void {
  for (const key of keys) {
    memoryStore.delete(key);
  }
}

export function clearAllMemoryCache(): void {
  memoryStore.clear();
}

export async function readSwrCache<T>(key: string): Promise<T | null> {
  const mem = getMemoryCache<T>(key);
  if (mem !== null) return mem;
  const disk = await loadOfflineCache<T>(key).catch(() => null);
  if (disk !== null) {
    setMemoryCache(key, disk);
  }
  return disk;
}

export function writeSwrCache<T>(key: string, value: T): void {
  setMemoryCache(key, value);
  void saveOfflineCache(key, value).catch(() => {});
}
