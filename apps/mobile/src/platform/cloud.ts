/**
 * Cloud folders for notes (HIP-0002 Section 6): iCloud (iOS) and Google Drive's app data folder, through
 * react-native-cloud-storage. Both need accounts set up by the project operator (app.config.js); until then they report
 * why they are unavailable. Development builds also offer a test folder on the phone, to check syncing and restoring
 * without any cloud.
 */
import { Platform } from "react-native";
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import type { CloudFolder } from "../logic/cloudNotes";

export type CloudProvider = "icloud" | "googledrive" | "test";
export type Unavailable = "not_configured" | "not_signed_in" | "not_supported";

const FOLDER = "humanity-notes";
const raw = (Constants.expoConfig?.extra ?? {}) as { icloud?: unknown; googleClientId?: unknown };
// Only real values count: build tools may pass an unset variable through as an empty object.
const extra = { icloud: raw.icloud === true, googleClientId: typeof raw.googleClientId === "string" && raw.googleClientId.length > 0 ? raw.googleClientId : null };

export function providers(): CloudProvider[] {
  const out: CloudProvider[] = Platform.OS === "ios" ? ["icloud", "googledrive"] : ["googledrive"];
  if (__DEV__) out.push("test");
  return out;
}

type RNCloud = {
  isCloudAvailable(): Promise<boolean>;
  exists(path: string, scope?: string): Promise<boolean>;
  mkdir(path: string, scope?: string): Promise<void>;
  readdir(path: string, scope?: string): Promise<string[]>;
  readFile(path: string, scope?: string): Promise<string>;
  writeFile(path: string, data: string, scope?: string): Promise<void>;
  unlink(path: string, scope?: string): Promise<void>;
};

/** Loaded only when used, so builds without the native module (older development builds) still start. */
function loadCloudStorage(provider: "icloud" | "googledrive"): RNCloud | null {
  try {
    const m = require("react-native-cloud-storage") as { CloudStorage: new (p: string) => RNCloud; CloudStorageProvider: Record<string, string> };
    return new m.CloudStorage(provider === "icloud" ? m.CloudStorageProvider.ICloud! : m.CloudStorageProvider.GoogleDrive!);
  } catch {
    return null;
  }
}

class NativeFolder implements CloudFolder {
  constructor(private readonly cloud: RNCloud) {}
  private path(name: string) {
    return `/${FOLDER}/${name}`;
  }
  async ensure() {
    if (!(await this.cloud.exists(`/${FOLDER}`, "app_data"))) await this.cloud.mkdir(`/${FOLDER}`, "app_data");
  }
  async list() {
    return this.cloud.readdir(`/${FOLDER}`, "app_data");
  }
  async read(name: string) {
    return (await this.cloud.exists(this.path(name), "app_data")) ? this.cloud.readFile(this.path(name), "app_data") : null;
  }
  async write(name: string, text: string) {
    await this.cloud.writeFile(this.path(name), text, "app_data");
  }
  async remove(name: string) {
    await this.cloud.unlink(this.path(name), "app_data");
  }
}

/** A folder in the app's own documents on this phone: a stand-in for a cloud, for development only. */
class TestFolder implements CloudFolder {
  private readonly dir = new Directory(Paths.document, "humanity-cloud-test");
  async list() {
    if (!this.dir.exists) return [];
    return this.dir.list().map((e) => e.name);
  }
  async read(name: string) {
    const f = new File(this.dir, name);
    return f.exists ? f.text() : null;
  }
  async write(name: string, text: string) {
    if (!this.dir.exists) this.dir.create({ intermediates: true });
    const f = new File(this.dir, name);
    if (!f.exists) f.create();
    f.write(text);
  }
  async remove(name: string) {
    const f = new File(this.dir, name);
    if (f.exists) f.delete();
  }
}

/** Opens the notes folder of a provider, or says why it cannot be used. */
export async function openCloudFolder(provider: CloudProvider): Promise<{ folder: CloudFolder } | { unavailable: Unavailable }> {
  if (provider === "test") return __DEV__ ? { folder: new TestFolder() } : { unavailable: "not_supported" };
  if (provider === "icloud" && (Platform.OS !== "ios" || !extra.icloud)) return { unavailable: Platform.OS !== "ios" ? "not_supported" : "not_configured" };
  // Google Drive needs a sign-in with the project's OAuth client; the sign-in flow comes with that client.
  if (provider === "googledrive") return { unavailable: extra.googleClientId ? "not_signed_in" : "not_configured" };
  const cloud = loadCloudStorage(provider);
  if (!cloud) return { unavailable: "not_configured" };
  if (!(await cloud.isCloudAvailable().catch(() => false))) return { unavailable: "not_signed_in" };
  const folder = new NativeFolder(cloud);
  await folder.ensure();
  return { folder };
}
