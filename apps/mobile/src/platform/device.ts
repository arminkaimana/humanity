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
import { fromBase64url, toBase64url } from "@humanity/protocol";
import * as v2 from "@humanity/protocol/v2";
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
  if (!secret) return null;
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
  v2.keyPairFromSecret(secret);
  await SecureStore.setItemAsync(KEY_ITEM, secret, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

export async function deleteDeviceKey(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY_ITEM);
}

const LETTER_KEY_ITEM = "humanity.letter-key";

/**
 * The person's letter key (X-Wing, HIP-0002): the writer's own slot in every letter they seal, so a letter can be read
 * again with this key alone. Created the first time a letter is sealed; moved with the device-to-device transfer.
 */
export async function letterKey(): Promise<v2.LetterKeyPair> {
  const seed = await SecureStore.getItemAsync(LETTER_KEY_ITEM);
  if (seed) return v2.letterKeyPair(fromBase64url(seed, 32));
  const key = v2.letterKeyPair();
  await SecureStore.setItemAsync(LETTER_KEY_ITEM, key.secretKey, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  return key;
}

export async function letterKeySecret(): Promise<string | null> {
  return SecureStore.getItemAsync(LETTER_KEY_ITEM);
}

/** Keeps a letter key moved from another device, only if this device has none yet. */
export async function adoptLetterKey(secret: string): Promise<boolean> {
  v2.letterKeyPair(fromBase64url(secret, 32));
  if (await SecureStore.getItemAsync(LETTER_KEY_ITEM)) return false;
  await SecureStore.setItemAsync(LETTER_KEY_ITEM, secret, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  return true;
}

const NOTES_KEY_ITEM = "humanity.notes-key";
const NOTES_CODE_ITEM = "humanity.notes-recovery-code";

/** The key that encrypts notes in the person's cloud, and its recovery code (HIP-0002 Section 6). */
export async function loadNotesKey(): Promise<{ key: Uint8Array; code: string } | null> {
  const [key, code] = await Promise.all([SecureStore.getItemAsync(NOTES_KEY_ITEM), SecureStore.getItemAsync(NOTES_CODE_ITEM)]);
  return key && code ? { key: fromBase64url(key, 32), code } : null;
}

export async function storeNotesKey(key: Uint8Array, code: string): Promise<void> {
  await SecureStore.setItemAsync(NOTES_KEY_ITEM, toBase64url(key), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  await SecureStore.setItemAsync(NOTES_CODE_ITEM, code, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

export async function deleteNotesKey(): Promise<void> {
  await SecureStore.deleteItemAsync(NOTES_KEY_ITEM);
  await SecureStore.deleteItemAsync(NOTES_CODE_ITEM);
}
