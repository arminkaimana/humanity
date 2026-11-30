/// <reference lib="webworker" />
/** Mines and signs an event off the main thread, so the page stays responsive during proof of work. */
import { createEvent, type EventDraft } from "@humanity/protocol/v2";

self.onmessage = (e: MessageEvent<{ draft: EventDraft<unknown>; secretKey: string; publicKey: string }>) => {
  try {
    const r = createEvent(e.data.draft, e.data.secretKey, e.data.publicKey);
    (self as unknown as Worker).postMessage({ ok: true, ...r });
  } catch (error) {
    (self as unknown as Worker).postMessage({ ok: false, error: (error as Error).message });
  }
};
