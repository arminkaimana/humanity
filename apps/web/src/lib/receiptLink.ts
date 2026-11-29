/** Private receipt links keep the secret in the URL fragment, which browsers never send to servers. */

const FRAGMENT = /^#?([0-9a-f]{32})\.([A-Za-z0-9_-]{16,128})$/;

export function receiptFragment(id: string, secret: string): string {
  return `#${id}.${secret}`;
}

export function receiptUrl(origin: string, id: string, secret: string): string {
  return `${origin}/receipt${receiptFragment(id, secret)}`;
}

export function parseReceiptFragment(hash: string): { id: string; secret: string } | null {
  const m = FRAGMENT.exec(hash.trim());
  return m ? { id: m[1]!, secret: m[2]! } : null;
}
