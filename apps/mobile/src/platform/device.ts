/**
 * Device services: connection and charging state, sharing and opening files, and the optional author key kept in
 * secure storage.
 */
import * as Battery from "expo-battery";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Network from "expo-network";
import * as SecureStore from "expo-secure-store";
import * as Sharing from "expo-sharing";
import { randomBytes } from "@noble/hashes/utils.js";
import { fromBase64url, isCompositeSecretKey, toBase64url } from "@humanity/protocol";
import * as v2 from "@humanity/protocol/v2";
import { syncedKeys } from "../../modules/humanity-keys";
import type { Connection, Power } from "../logic/guardian";

export async function readConditions(): Promise<{ connection: Connection; power: Power }> {
  let connection: Connection = "unknown";
  let power: Power = "unknown";
  try {
    const n = await Network.getNetworkStateAsync();
    if (n.isConnected === false) connection = "none";
    else if (n.type === Network.NetworkStateType.WIFI) connection = "wifi";
    else if (n.type === Network.NetworkStateType.ETHERNET) connection = "ethernet";
    else if (n.type === Network.NetworkStateType.CELLULAR) connection = "cellular";
    else if (n.type === Network.NetworkStateType.NONE) connection = "none";
  } catch {
    connection = "unknown";
  }
  try {
    const b = await Battery.getBatteryStateAsync();
    if (b === Battery.BatteryState.CHARGING) power = "charging";
    else if (b === Battery.BatteryState.FULL) power = "full";
    else if (b === Battery.BatteryState.UNPLUGGED || b === Battery.BatteryState.NOT_CHARGING) power = "unplugged";
  } catch {
    power = "unknown";
  }
  return { connection, power };
}

/** Writes text to a temporary file and opens the system share sheet, so the person decides where it goes. */
export async function shareTextFile(filename: string, text: string, mimeType: string): Promise<void> {
  const file = new File(Paths.cache, filename);
  file.create({ overwrite: true });
  file.write(text);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
}

/** Lets the person pick one file; returns its name and text, or null if they cancelled. */
export async function pickTextFile(): Promise<{ name: string; text: string } | null> {
  const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false, type: ["application/json", "application/octet-stream", "text/plain", "*/*"] });
  if (r.canceled || !r.assets[0]) return null;
  const asset = r.assets[0];
  return { name: asset.name, text: await new File(asset.uri).text() };
}

const KEY_ITEM = "humanity.author-secret-key";

export async function loadDeviceKey(): Promise<v2.KeyPair | null> {
  const secret = await SecureStore.getItemAsync(KEY_ITEM);
  // Only composite post-quantum keys sign events (HIP-0004); an Ed25519-only key from before is not used again.
  if (!secret || !isCompositeSecretKey(secret)) return null;
  try {
    return v2.keyPairFromSecret(secret);
  } catch {
    return null;
  }
}

/** Returns the key kept on this device, creating one the first time the person chooses to keep a key. */
export async function deviceKey(): Promise<v2.KeyPair> {
  const existing = await loadDeviceKey();
  if (existing) return existing;
  const key = v2.generateKeyPair();
  await SecureStore.setItemAsync(KEY_ITEM, key.secretKey, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  return key;
}

/** The secret of the key kept on this device, only to move it to another device the person chose. */
export async function deviceKeySecret(): Promise<string | null> {
  return SecureStore.getItemAsync(KEY_ITEM);
}

/** Keeps a key moved from another device, replacing any key already kept here. Refuses anything that is not a key. */
export async function storeDeviceKey(secret: string): Promise<void> {
  if (!isCompositeSecretKey(secret)) throw new Error("not a composite key");
  v2.keyPairFromSecret(secret);
  await SecureStore.setItemAsync(KEY_ITEM, secret, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

export async function deleteDeviceKey(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY_ITEM);
}

const LETTER_KEY_ITEM = "humanity.letter-key";
const NOTES_KEY_ITEM = "humanity.notes-key";
const NOTES_CODE_ITEM = "humanity.notes-recovery-code";
const MESSAGING_KEY_ITEM = "humanity.messaging-key";
const INSTALLATION_ITEM = "humanity.installation";

/**
 * Keys are kept twice: in this device's secure storage, and in the platform's synced key store (iCloud Keychain,
 * Android Block Store) so that they reach a new phone with the person's account. The synced store is best effort:
 * builds without it, or a failure, leave the device copy as the only one.
 */
async function syncedGet(item: string): Promise<string | null> {
  try {
    return (await syncedKeys?.get(item)) ?? null;
  } catch {
    return null;
  }
}

async function syncedSet(item: string, value: string): Promise<void> {
  try {
    await syncedKeys?.set(item, value);
  } catch {
    /* the device copy remains */
  }
}

async function syncedRemove(item: string): Promise<void> {
  try {
    await syncedKeys?.remove(item);
  } catch {
    /* nothing to remove */
  }
}

/** Reads a key from this device, or from the synced store (a new phone), keeping a device copy of what it finds. */
async function readKey(item: string): Promise<string | null> {
  const local = await SecureStore.getItemAsync(item);
  if (local) return local;
  const synced = await syncedGet(item);
  if (synced) await SecureStore.setItemAsync(item, synced, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  return synced;
}

async function writeKey(item: string, value: string): Promise<void> {
  await SecureStore.setItemAsync(item, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  await syncedSet(item, value);
}

/** Whether this build can carry keys to a new phone, and whether the platform encrypts them end to end. */
export async function syncedKeysStatus(): Promise<"available" | "no_screen_lock" | "unavailable"> {
  if (!syncedKeys) return "unavailable";
  try {
    return (await syncedKeys.isEndToEndEncrypted()) ? "available" : "no_screen_lock";
  } catch {
    return "unavailable";
  }
}

/** Copies keys that exist only on this device (made before keys were synced) to the synced store. */
export async function syncExistingKeys(): Promise<void> {
  for (const item of [LETTER_KEY_ITEM, NOTES_KEY_ITEM, NOTES_CODE_ITEM, MESSAGING_KEY_ITEM]) {
    const local = await SecureStore.getItemAsync(item);
    if (local && (await syncedGet(item)) !== local) await syncedSet(item, local);
  }
}

/**
 * The person's messaging key (HIP-0003): the same on every device of the person, so that a phone and a tablet are one
 * person in chats. It follows the person through the synced key store like the letter key.
 */
export async function messagingKeySecret(): Promise<string | null> {
  return readKey(MESSAGING_KEY_ITEM);
}

export async function storeMessagingKey(secret: string): Promise<void> {
  await writeKey(MESSAGING_KEY_ITEM, secret);
}

/**
 * An identifier of this installation that never leaves the device: not synced and not in any backup. A personal
 * database restored from a backup sees a different one and becomes a new device in chats.
 */
export async function installationId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(INSTALLATION_ITEM);
  if (existing) return existing;
  const id = toBase64url(randomBytes(16));
  await SecureStore.setItemAsync(INSTALLATION_ITEM, id, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  return id;
}

/**
 * The person's letter key (X-Wing, HIP-0002): the writer's own slot in every letter they seal, so a letter can be read
 * again with this key alone. Created the first time a letter is sealed; follows the person to a new phone.
 */
export async function letterKey(): Promise<v2.LetterKeyPair> {
  const seed = await readKey(LETTER_KEY_ITEM);
  if (seed) return v2.letterKeyPair(fromBase64url(seed, 32));
  const key = v2.letterKeyPair();
  await writeKey(LETTER_KEY_ITEM, key.secretKey);
  return key;
}

export async function letterKeySecret(): Promise<string | null> {
  return readKey(LETTER_KEY_ITEM);
}

/** Keeps a letter key moved from another device, only if this device has none yet. */
export async function adoptLetterKey(secret: string): Promise<boolean> {
  v2.letterKeyPair(fromBase64url(secret, 32));
  if (await readKey(LETTER_KEY_ITEM)) return false;
  await writeKey(LETTER_KEY_ITEM, secret);
  return true;
}

/** The key that encrypts notes in the person's cloud, and its recovery code (HIP-0002 Section 6). */
export async function loadNotesKey(): Promise<{ key: Uint8Array; code: string } | null> {
  const [key, code] = [await readKey(NOTES_KEY_ITEM), await readKey(NOTES_CODE_ITEM)];
  return key && code ? { key: fromBase64url(key, 32), code } : null;
}

/** A recovery code that arrived through the synced store (a new phone), without its key yet. */
export async function syncedRecoveryCode(): Promise<string | null> {
  return readKey(NOTES_CODE_ITEM);
}

export async function storeNotesKey(key: Uint8Array, code: string): Promise<void> {
  await writeKey(NOTES_KEY_ITEM, toBase64url(key));
  await writeKey(NOTES_CODE_ITEM, code);
}

/** Forgets the notes key on this device and in the synced store. */
export async function deleteNotesKey(): Promise<void> {
  for (const item of [NOTES_KEY_ITEM, NOTES_CODE_ITEM]) {
    await SecureStore.deleteItemAsync(item);
    await syncedRemove(item);
  }
}
