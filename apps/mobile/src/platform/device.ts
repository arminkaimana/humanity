/** Device services: connection and charging state, sharing files, and the optional author key kept in secure storage. */
import * as Battery from "expo-battery";
import { File, Paths } from "expo-file-system";
import * as Network from "expo-network";
import * as SecureStore from "expo-secure-store";
import * as Sharing from "expo-sharing";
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

export async function deleteDeviceKey(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY_ITEM);
}
