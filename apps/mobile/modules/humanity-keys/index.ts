/**
 * Small secrets (keys) that move to a new phone with the person's account, using the platforms' own mechanisms:
 * iCloud Keychain (synchronizable keychain items) on Apple devices, Google's Block Store on Android. Values are short
 * strings. Nothing here encrypts or derives anything; the platforms protect the items end to end.
 */
import { requireOptionalNativeModule } from "expo";

interface Native {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Whether items are protected end to end when backed up (Android: a screen lock is set; Apple: always). */
  isEndToEndEncrypted(): Promise<boolean>;
}

const native = requireOptionalNativeModule<Native>("HumanityKeys");

/** Null in builds without the native module (Expo Go, older development builds). */
export const syncedKeys: Native | null = native;
