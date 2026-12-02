/**
 * Opens the messenger (HIP-0003) the same way in the app and in the background task: with the person's messaging key
 * from the synced key store, so that all their devices are one person, and with this installation's identifier, so
 * that a database restored from a backup becomes a new device.
 */
import type { SqlDatabase } from "@humanity/database";
import { HttpRelay, Messenger } from "@humanity/messenger";
import { SqlMessengerStore } from "../logic/messengerStore";
import { installationId, messagingKeySecret, storeMessagingKey } from "./device";

export async function openMessenger(personal: SqlDatabase, relayUrl: string): Promise<Messenger> {
  const synced = await messagingKeySecret().catch(() => null);
  const m = await Messenger.open(new SqlMessengerStore(personal), new HttpRelay(relayUrl), { identitySecret: synced ?? undefined, installation: await installationId() });
  // The first device of a person shares its key; a device that already had chats under another key keeps its own.
  if (!synced) await storeMessagingKey(m.identity.secretKey).catch(() => undefined);
  return m;
}
