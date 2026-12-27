// Shared local-only guard for the dev/test scripts. Decides on the PARSED hostname, never on a pattern, so
// look-alikes (127.0.0.1.evil.com, credentials tricks such as http://127.0.0.1:1@evil.com) are refused.
// Error messages never include the URL (it can contain a password).
const LOCAL_HOSTS = ["127.0.0.1", "localhost"];

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function isLocalUrl(url) {
  const h = hostOf(url);
  return h !== null && LOCAL_HOSTS.includes(h);
}

/** Throws unless `url` (http API URL or postgres URL) points at this machine. */
export function assertLocalUrl(url, what) {
  if (!url || !isLocalUrl(url)) throw new Error(`Refusing to run: the ${what} is not local (127.0.0.1 or localhost)`);
}
