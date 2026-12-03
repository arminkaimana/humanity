/** Turning on notes in a cloud folder (HIP-0002 Section 6), shared by Settings and by the automatic restore on a new phone. */
import { randomBytes } from "@noble/hashes/utils.js";
import { CloudNotesError, createVault, hasVault, newRecoveryCode, openVault } from "../logic/cloudNotes";
import { openCloudFolder, type CloudProvider, type Unavailable } from "./cloud";
import { storeNotesKey, syncedRecoveryCode } from "./device";

/**
 * Turns on notes in a cloud folder. Without asking for anything when possible: a new notes key, wrapped in the folder
 * under a recovery code that is kept with the key in the synced key store; or, on a new phone, the existing notes
 * opened with the code that arrived through that store. Returns "restore" when the folder holds notes and no code
 * arrived, so the person has to type it.
 */
export async function enableCloud(provider: CloudProvider, setProvider: (p: CloudProvider) => Promise<void>): Promise<"done" | "restore" | Unavailable> {
  const r = await openCloudFolder(provider);
  if ("unavailable" in r) return r.unavailable;
  if (await hasVault(r.folder)) {
    const code = await syncedRecoveryCode();
    if (!code) return "restore";
    try {
      await storeNotesKey(await openVault(r.folder, code), code);
    } catch (e) {
      if (e instanceof CloudNotesError && e.code === "wrong_code") return "restore";
      throw e;
    }
  } else {
    const key = randomBytes(32);
    const code = newRecoveryCode();
    await createVault(r.folder, key, code);
    await storeNotesKey(key, code);
  }
  await setProvider(provider);
  return "done";
}

