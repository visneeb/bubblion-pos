// The last Store a user picked on this device. A hint only: it is validated against my_stores() before use.
const key = (userId: string) => `bubblion:active-store:v1:${userId}`;

export function readStorePreference(userId: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key(userId)) ?? null;
  } catch {
    return null;
  }
}

export function writeStorePreference(userId: string, storeId: string) {
  try {
    globalThis.localStorage?.setItem(key(userId), storeId);
  } catch {
    // shortcut: the choice is not remembered when storage is blocked; the user picks again next visit
  }
}
