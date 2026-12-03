/**
 * The time lock for sealed letters (HMP-2 Section 4.8): drand quicknet through drand's own tlock library.
 *
 * Locking needs no network: it uses only the published quicknet chain information. Unlocking needs the beacon of the
 * letter's round, which is fetched from any of several independent drand endpoints and verified by tlock-js against
 * the chain's public key before it is used, so no endpoint has to be trusted.
 */
import { defaultChainInfo, timelockDecrypt, timelockEncrypt, Buffer, type ChainClient } from "tlock-js";
import * as v2 from "@humanity/protocol/v2";
import type { FetchFn } from "./relay";

/** Public drand HTTP endpoints run by different League of Entropy members. Any one of them is enough. */
export const DRAND_ENDPOINTS = ["https://api.drand.sh", "https://api2.drand.sh", "https://api3.drand.sh", "https://drand.cloudflare.com"] as const;

export interface Beacon {
  round: number;
  randomness: string;
  signature: string;
}

/** Thrown when a round is not public yet, so the letter cannot be opened yet. */
export class RoundNotYetError extends Error {
  constructor(readonly round: number) {
    super(`drand round ${round} is not public yet`);
    this.name = "RoundNotYetError";
  }
}

function chainClient(get: (round: number) => Promise<Beacon>): ChainClient {
  if (defaultChainInfo.hash !== v2.DRAND_QUICKNET.chainHash || defaultChainInfo.public_key !== v2.DRAND_QUICKNET.publicKey) {
    throw new Error("tlock-js default chain is not drand quicknet");
  }
  return {
    options: { disableBeaconVerification: false, noCache: true, chainVerificationParams: { chainHash: v2.DRAND_QUICKNET.chainHash, publicKey: v2.DRAND_QUICKNET.publicKey } },
    chain: () => ({ baseUrl: "humanity", info: async () => defaultChainInfo }),
    latest: async () => {
      throw new Error("not used");
    },
    get,
  } as unknown as ChainClient;
}

/** tlock-js logs every beacon it receives; keep the console clean. */
async function quietly<T>(f: () => Promise<T>): Promise<T> {
  const log = console.log;
  console.log = () => {};
  try {
    return await f();
  } finally {
    console.log = log;
  }
}

/** Fetches a quicknet beacon from the first endpoint that has it. */
export async function fetchBeacon(round: number, fetchFn: FetchFn, now: () => Date = () => new Date(), endpoints: readonly string[] = DRAND_ENDPOINTS): Promise<Beacon> {
  if (Date.parse(v2.timeOfRound(round)) > now().getTime()) throw new RoundNotYetError(round);
  let last: unknown = null;
  for (const base of endpoints) {
    try {
      const res = await fetchFn(`${base}/${v2.DRAND_QUICKNET.chainHash}/public/${round}`, { headers: { accept: "application/json" } });
      if (!res.ok) {
        last = new Error(`${base}: HTTP ${res.status}`);
        continue;
      }
      const b = JSON.parse(await res.text()) as Partial<Beacon>;
      if (b.round === round && typeof b.signature === "string" && typeof b.randomness === "string") return { round, signature: b.signature, randomness: b.randomness };
      last = new Error(`${base}: unexpected answer`);
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("no drand endpoint answered");
}

export function drandTimeLock(getBeacon: (round: number) => Promise<Beacon>): v2.TimeLock {
  const client = chainClient(getBeacon);
  return {
    async lock(round, key) {
      const armored = await timelockEncrypt(round, Buffer.from(key), client);
      const b64 = armored.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
      return new Uint8Array(Buffer.from(b64, "base64"));
    },
    async unlock(_round, ciphertext) {
      const out = await quietly(() => timelockDecrypt(Buffer.from(ciphertext).toString("binary"), client));
      return new Uint8Array(out);
    },
  };
}

/** The time lock the app uses: beacons come from drand's public endpoints over HTTPS. */
export function httpTimeLock(fetchFn: FetchFn = globalThis.fetch as unknown as FetchFn, now: () => Date = () => new Date()): v2.TimeLock {
  return drandTimeLock((round) => fetchBeacon(round, fetchFn, now));
}
