/** Proof of work and signing for events created in the browser (HMP-2 Section 3.4). */
import { v2 } from "../relay";

export async function signEvent<B>(draft: v2.EventDraft<B>, key: v2.KeyPair): Promise<{ id: string; signed: v2.SignedEvent<B> }> {
  if (typeof Worker !== "undefined") {
    try {
      const worker = new Worker(new URL("./miner.worker.ts", import.meta.url), { type: "module" });
      return await new Promise((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<{ ok: boolean; id?: string; signed?: v2.SignedEvent<B>; error?: string }>) => {
          worker.terminate();
          if (e.data.ok) resolve({ id: e.data.id!, signed: e.data.signed! });
          else reject(new Error(e.data.error));
        };
        worker.onerror = (err) => {
          worker.terminate();
          reject(err);
        };
        worker.postMessage({ draft, secretKey: key.secretKey, publicKey: key.publicKey });
      });
    } catch {
      /* fall back to the main thread */
    }
  }
  return v2.createEvent(draft, key.secretKey, key.publicKey);
}
