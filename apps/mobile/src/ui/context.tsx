import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { getLocales } from "expo-localization";
import { systemClock, type StoreStats, type SyncReport } from "@humanity/core/portable";
import { LOCALES, pickLocale, translator, type Locale, type Translate } from "../i18n";
import { HeldStore } from "../logic/held";
import { LettersStore } from "../logic/letters";
import { ReceivedLettersStore, SealedLettersStore } from "../logic/sealed";
import type { Messenger } from "@humanity/messenger";
import { openMessenger } from "../platform/messenger";
import { syncNotes, type SyncReport as NotesSyncReport } from "../logic/cloudNotes";
import { openCloudFolder, type CloudProvider, type Unavailable } from "../platform/cloud";
import { loadNotesKey, syncExistingKeys, syncedRecoveryCode } from "../platform/device";
import { enableCloud } from "../platform/cloudSetup";
import { Platform } from "react-native";
import { httpTimeLock } from "../logic/timelock";
import type { TimeLock } from "@humanity/protocol/v2";
import { NotesStore } from "../logic/notes";
import { DEFAULT_RELAY, RelayClient, type RelayInfo } from "../logic/relay";
import { AUTO_SYNC_INTERVAL_MS, blockers, defaultGuardianSettings, guardianStats, syncGuardian, type Blocker, type GuardianSettings } from "../logic/guardian";
import { preparePersonal, prepareGuardian } from "../logic/schema";
import { SettingsStore } from "../logic/settings";
import { ExpoSqlDatabase } from "../platform/db";
import { readConditions } from "../platform/device";
import { syncBackgroundRegistration, type BackgroundRun } from "../platform/background";

export interface CloudState {
  provider: CloudProvider | null;
  syncing: boolean;
  last: { at: string; report: NotesSyncReport } | null;
  error: Unavailable | "failed" | "no_key" | null;
}

export type Load<T> = { state: "loading" } | { state: "ok"; value: T } | { state: "error"; error: string };

export interface GuardianState {
  settings: GuardianSettings;
  stats: StoreStats | null;
  blockers: Blocker[];
  syncing: boolean;
  last: { at: string; report: SyncReport } | null;
  error: string | null;
  /** The last run of the background task, if the system has run it. */
  background: BackgroundRun | null;
}

interface AppValue {
  t: Translate;
  locale: Locale;
  localePref: Locale | "system";
  setLocalePref(l: Locale | "system"): Promise<void>;
  relayUrl: string;
  setRelayUrl(url: string): Promise<void>;
  relay: RelayClient;
  info: Load<RelayInfo>;
  reloadInfo(): void;
  notes: NotesStore;
  letters: LettersStore;
  /** Letters sealed into the network from this device, and letters received (HIP-0002). */
  sealed: SealedLettersStore;
  received: ReceivedLettersStore;
  /** drand time lock over HTTPS, used to open letters on their date. */
  timeLock: TimeLock;
  held: HeldStore;
  /** The messenger (HIP-0003), opened on the current relay. */
  messenger: Load<Messenger>;
  /** Opens the messenger again, after its messaging key changed. */
  reopenMessenger(): void;
  /** Reads new messages from the relay; screens reload when `chatsVersion` changes. */
  syncChats(): Promise<void>;
  chatsVersion: number;
  chatsChanged(): void;
  /** Notes in the person's cloud (HIP-0002 Section 6): the chosen provider, or null when off. */
  cloud: CloudState;
  setCloudProvider(provider: CloudProvider | null): Promise<void>;
  /** Syncs notes with the cloud now, if it is on. */
  syncCloud(): Promise<void>;
  /** The personal database, for moving everything to another device. */
  personalDb: ExpoSqlDatabase;
  /** Changes whenever personal data was added from outside (a transfer), so screens reload. */
  dataVersion: number;
  dataChanged(): void;
  guardian: GuardianState;
  guardianDb: ExpoSqlDatabase;
  updateGuardian(patch: Partial<GuardianSettings>): Promise<void>;
  syncNow(opts?: { ignoreConditions?: boolean }): Promise<void>;
  refreshGuardian(): Promise<void>;
}

const Ctx = createContext<AppValue | null>(null);

export function useApp(): AppValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("AppProvider missing");
  return v;
}

interface Opened {
  personal: ExpoSqlDatabase;
  guardianDb: ExpoSqlDatabase;
  settings: SettingsStore;
  relayUrl: string;
  localePref: Locale | "system";
  guardian: GuardianSettings;
  cloud: { provider: CloudProvider | null; last: CloudState["last"] };
}

async function openAll(): Promise<Opened> {
  const personal = await ExpoSqlDatabase.open("humanity-personal.db");
  await preparePersonal(personal);
  const guardianDb = await ExpoSqlDatabase.open("humanity-guardian.db");
  await prepareGuardian(guardianDb);
  const settings = new SettingsStore(personal);
  return {
    personal,
    guardianDb,
    settings,
    relayUrl: await settings.get("relay", DEFAULT_RELAY),
    localePref: await settings.get<Locale | "system">("locale", "system"),
    guardian: { ...defaultGuardianSettings(), ...(await settings.get<Partial<GuardianSettings>>("guardian", {})) },
    cloud: await settings.get<Opened["cloud"]>("cloud", { provider: null, last: null }),
  };
}

export function AppProvider({ children, splash }: { children: ReactNode; splash: (error: string | null) => ReactNode }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  useEffect(() => {
    openAll().then(setOpened, (e: Error) => setOpenError(e.message));
  }, []);
  if (!opened) return <>{splash(openError)}</>;
  return <Ready opened={opened}>{children}</Ready>;
}

function Ready({ opened, children }: { opened: Opened; children: ReactNode }) {
  const [localePref, setLocalePrefState] = useState(opened.localePref);
  const [relayUrl, setRelayUrlState] = useState(opened.relayUrl);
  const [infoTick, setInfoTick] = useState(0);
  const [info, setInfo] = useState<Load<RelayInfo>>({ state: "loading" });
  const locale: Locale = localePref === "system" ? pickLocale(getLocales().map((l) => l.languageTag)) : localePref;
  const t = useMemo(() => translator(locale), [locale]);
  const relay = useMemo(() => new RelayClient(relayUrl), [relayUrl]);
  const notes = useMemo(() => new NotesStore(opened.personal), [opened]);
  const held = useMemo(() => new HeldStore(opened.personal), [opened]);
  const letters = useMemo(() => new LettersStore(opened.personal), [opened]);
  const sealed = useMemo(() => new SealedLettersStore(opened.personal), [opened]);
  const received = useMemo(() => new ReceivedLettersStore(opened.personal), [opened]);
  const timeLock = useMemo(() => httpTimeLock(), []);
  const [dataVersion, setDataVersion] = useState(0);
  const [messenger, setMessenger] = useState<Load<Messenger>>({ state: "loading" });
  const [messengerGeneration, setMessengerGeneration] = useState(0);
  const reopenMessenger = useCallback(() => setMessengerGeneration((n) => n + 1), []);
  const [chatsVersion, setChatsVersion] = useState(0);
  const [cloud, setCloud] = useState<CloudState>({ provider: opened.cloud.provider, syncing: false, last: opened.cloud.last, error: null });
  const cloudRef = useRef(cloud);
  cloudRef.current = cloud;

  const syncCloud = useCallback(async () => {
    const c = cloudRef.current;
    if (!c.provider || c.syncing) return;
    setCloud((s) => ({ ...s, syncing: true, error: null }));
    try {
      const keys = await loadNotesKey();
      if (!keys) return setCloud((s) => ({ ...s, syncing: false, error: "no_key" }));
      const opened2 = await openCloudFolder(c.provider);
      if ("unavailable" in opened2) return setCloud((s) => ({ ...s, syncing: false, error: opened2.unavailable }));
      const report = await syncNotes(opened.personal, opened2.folder, keys.key);
      const last = { at: new Date().toISOString(), report };
      await opened.settings.set("cloud", { provider: c.provider, last });
      setCloud((s) => ({ ...s, syncing: false, last }));
      if (report.downloaded || report.deleted || report.conflicts) setDataVersion((n) => n + 1);
    } catch {
      setCloud((s) => ({ ...s, syncing: false, error: "failed" }));
    }
  }, [opened]);

  const setCloudProvider = useCallback(
    async (provider: CloudProvider | null) => {
      await opened.settings.set("cloud", { provider, last: null });
      cloudRef.current = { provider, syncing: false, last: null, error: null };
      setCloud(cloudRef.current);
      if (provider) await syncCloud();
    },
    [opened, syncCloud],
  );

  // Keys made before keys were synced go to the synced store. On a new iPhone whose iCloud Keychain brought the notes
  // recovery code, notes in iCloud are turned on and restored without asking anything.
  useEffect(() => {
    void (async () => {
      await syncExistingKeys();
      if (Platform.OS === "ios" && !cloudRef.current.provider && (await syncedRecoveryCode())) {
        await enableCloud("icloud", setCloudProvider).catch(() => "failed");
      }
    })();
  }, [setCloudProvider]);

  // The background task may have received messages and opened letters while the app was away: coming back to the
  // front reloads what the screens show.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      setChatsVersion((n) => n + 1);
      setDataVersion((n) => n + 1);
    });
    return () => sub.remove();
  }, []);

  // Notes sync when the app comes to the front and every few minutes while it is open.
  useEffect(() => {
    void syncCloud();
    const timer = setInterval(() => void syncCloud(), 5 * 60_000);
    const sub = AppState.addEventListener("change", (s) => s === "active" && void syncCloud());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [syncCloud]);
  const syncing = useRef(false);

  // The messenger opens on the current relay and keeps key packages published there, so others can start chats.
  useEffect(() => {
    let live = true;
    setMessenger({ state: "loading" });
    openMessenger(opened.personal, relayUrl).then(
      (m) => {
        if (!live) return;
        setMessenger({ state: "ok", value: m });
        m.publishKeyPackages().catch(() => {});
      },
      (e: Error) => live && setMessenger({ state: "error", error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [opened, relayUrl, messengerGeneration]);

  const syncChats = useCallback(async () => {
    if (messenger.state !== "ok" || syncing.current) return;
    syncing.current = true;
    try {
      const r = await messenger.value.sync();
      if (r.joined.length || r.received.length) setChatsVersion((n) => n + 1);
    } finally {
      syncing.current = false;
    }
  }, [messenger]);

  useEffect(() => {
    let live = true;
    setInfo({ state: "loading" });
    relay.info().then(
      (value) => live && setInfo({ state: "ok", value }),
      (e: Error) => live && setInfo({ state: "error", error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [relay, infoTick]);

  const [guardian, setGuardian] = useState<GuardianState>({ settings: opened.guardian, stats: null, blockers: [], syncing: false, last: null, error: null, background: null });
  const guardianRef = useRef(guardian);
  guardianRef.current = guardian;
  const lastAuto = useRef(0);

  const refreshGuardian = useCallback(async () => {
    const s = guardianRef.current.settings;
    const stats = s.network ? await guardianStats(opened.guardianDb, s.network, systemClock) : null;
    const env = await readConditions();
    const background = await opened.settings.get<BackgroundRun | null>("guardian.background", null);
    setGuardian((g) => ({ ...g, stats, background, blockers: blockers(g.settings, env, stats) }));
  }, [opened]);

  const updateGuardian = useCallback(
    async (patch: Partial<GuardianSettings>) => {
      const next = { ...guardianRef.current.settings, ...patch };
      await opened.settings.set("guardian", next);
      guardianRef.current = { ...guardianRef.current, settings: next };
      setGuardian((g) => ({ ...g, settings: next }));
      await syncBackgroundRegistration(next.enabled);
      await refreshGuardian();
    },
    [opened, refreshGuardian],
  );

  const syncNow = useCallback(
    async (opts: { ignoreConditions?: boolean } = {}) => {
      const g = guardianRef.current;
      if (g.syncing || !g.settings.enabled || !g.settings.network) return;
      const env = await readConditions();
      const stats = await guardianStats(opened.guardianDb, g.settings.network, systemClock);
      const b = blockers(g.settings, env, stats).filter((x) => !(opts.ignoreConditions && (x === "needs_wifi" || x === "needs_charging")));
      if (b.length > 0) {
        setGuardian((s) => ({ ...s, blockers: b, stats }));
        return;
      }
      setGuardian((s) => ({ ...s, syncing: true, error: null }));
      try {
        const relayNetwork = (await new RelayClient(g.settings.relays[0] ?? relayUrl).info()).network;
        if (relayNetwork !== g.settings.network) throw new Error(`network:${relayNetwork}`);
        const run = await syncGuardian(opened.guardianDb, g.settings, g.settings.network, systemClock);
        setGuardian((s) => ({ ...s, syncing: false, last: { at: new Date().toISOString(), report: run.report }, stats: run.report.stats }));
      } catch (e) {
        setGuardian((s) => ({ ...s, syncing: false, error: (e as Error).message }));
      }
      await refreshGuardian();
    },
    [opened, relayUrl, refreshGuardian],
  );

  // Automatic Guardian syncs while the app is open, only when the person's conditions are met.
  useEffect(() => {
    void syncBackgroundRegistration(guardianRef.current.settings.enabled);
    void refreshGuardian();
    const tick = () => {
      const g = guardianRef.current;
      if (!g.settings.enabled || Date.now() - lastAuto.current < AUTO_SYNC_INTERVAL_MS) return;
      lastAuto.current = Date.now();
      void syncNow();
    };
    const timer = setInterval(tick, 60_000);
    // Coming back to the app also shows what a background run did meanwhile.
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      tick();
      void refreshGuardian();
    });
    tick();
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [refreshGuardian, syncNow]);

  const value: AppValue = {
    t,
    locale,
    localePref,
    async setLocalePref(l) {
      if (l !== "system" && !(LOCALES as readonly string[]).includes(l)) return;
      await opened.settings.set("locale", l);
      setLocalePrefState(l);
    },
    relayUrl,
    async setRelayUrl(url) {
      await opened.settings.set("relay", url);
      setRelayUrlState(url);
    },
    relay,
    info,
    reloadInfo: () => setInfoTick((n) => n + 1),
    notes,
    letters,
    sealed,
    received,
    timeLock,
    held,
    cloud,
    setCloudProvider,
    syncCloud,
    messenger,
    reopenMessenger,
    syncChats,
    chatsVersion,
    chatsChanged: () => setChatsVersion((n) => n + 1),
    personalDb: opened.personal,
    dataVersion,
    dataChanged: () => setDataVersion((n) => n + 1),
    guardian,
    guardianDb: opened.guardianDb,
    updateGuardian,
    syncNow,
    refreshGuardian,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
