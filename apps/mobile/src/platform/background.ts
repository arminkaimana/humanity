/**
 * The Guardian in the background (SPECIFICATION Section 9.2). The operating system decides when the task runs (at
 * most every 15 minutes, usually less often, typically while charging on Wi-Fi); each run applies exactly the same
 * conditions as a sync in the open app: enabled, the storage limit, and the person's Wi-Fi and charging choices.
 * Every event is verified before it is kept, by the node's own code.
 *
 * The task is defined when this module is imported, which must happen at start-up (index.ts), so that the system can
 * run it while the app is not open.
 */
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { systemClock } from "@humanity/core/portable";
import { blockers, defaultGuardianSettings, guardianStats, syncGuardian, type GuardianSettings } from "../logic/guardian";
import { RelayClient, DEFAULT_RELAY } from "../logic/relay";
import { preparePersonal, prepareGuardian } from "../logic/schema";
import { SettingsStore } from "../logic/settings";
import { ExpoSqlDatabase } from "./db";
import { readConditions } from "./device";

export const GUARDIAN_TASK = "humanity-guardian-sync";

export interface BackgroundRun {
  at: string;
  outcome: "synced" | "skipped" | "failed";
  /** Events stored, when synced; the blockers, when skipped; the error, when failed. */
  detail: string;
}

/** One background pass. Never throws: the outcome is recorded in settings for the Guardian screen. */
export async function guardianPass(): Promise<BackgroundRun> {
  const at = () => new Date().toISOString();
  let settings: SettingsStore | null = null;
  try {
    const personal = await ExpoSqlDatabase.open("humanity-personal.db");
    await preparePersonal(personal);
    settings = new SettingsStore(personal);
    const s: GuardianSettings = { ...defaultGuardianSettings(), ...(await settings.get<Partial<GuardianSettings>>("guardian", {})) };
    const guardianDb = await ExpoSqlDatabase.open("humanity-guardian.db");
    await prepareGuardian(guardianDb);
    const stats = s.network ? await guardianStats(guardianDb, s.network, systemClock) : null;
    const b = s.network ? blockers(s, await readConditions(), stats) : ["disabled"];
    let run: BackgroundRun;
    if (b.length > 0) {
      run = { at: at(), outcome: "skipped", detail: b.join(",") };
    } else {
      const relayUrl = s.relays[0] ?? (await settings.get("relay", DEFAULT_RELAY));
      const network = (await new RelayClient(relayUrl).info()).network;
      if (network !== s.network) throw new Error(`network:${network}`);
      const result = await syncGuardian(guardianDb, s, s.network!, systemClock);
      run = { at: at(), outcome: "synced", detail: String(result.report.peers.reduce((n, p) => n + p.stored, 0)) };
    }
    await settings.set("guardian.background", run);
    return run;
  } catch (e) {
    const run: BackgroundRun = { at: at(), outcome: "failed", detail: (e as Error).message };
    await settings?.set("guardian.background", run).catch(() => undefined);
    return run;
  }
}

TaskManager.defineTask(GUARDIAN_TASK, async () => {
  const run = await guardianPass();
  return run.outcome === "failed" ? BackgroundTask.BackgroundTaskResult.Failed : BackgroundTask.BackgroundTaskResult.Success;
});

/** Registers or unregisters the background task to match whether the Guardian is on. */
export async function syncBackgroundRegistration(enabled: boolean): Promise<void> {
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(GUARDIAN_TASK);
    if (enabled && !registered) await BackgroundTask.registerTaskAsync(GUARDIAN_TASK, { minimumInterval: 15 });
    if (!enabled && registered) await BackgroundTask.unregisterTaskAsync(GUARDIAN_TASK);
  } catch {
    // Expo Go and platforms without background tasks: the Guardian still syncs while the app is open.
  }
}

