/**
 * A TimeLock (src/v2/letter.ts) backed by drand's tlock library, for vector generation and tests.
 *
 * It works offline: locking needs only the published quicknet chain information, and unlocking uses beacons
 * passed in by the caller. Applications use the same library with drand's HTTP client instead.
 */

import { defaultChainInfo, timelockDecrypt, timelockEncrypt, Buffer, type ChainClient } from "tlock-js";
import { DRAND_QUICKNET, type TimeLock } from "../src/v2/index.js";

export interface Beacon {
  round: number;
  randomness: string;
  signature: string;
}

function offlineClient(beacons: readonly Beacon[]): ChainClient {
  if (defaultChainInfo.hash !== DRAND_QUICKNET.chainHash || defaultChainInfo.public_key !== DRAND_QUICKNET.publicKey) {
    throw new Error("tlock-js default chain is not drand quicknet");
  }
  const find = (round: number) => {
    const b = beacons.find((x) => x.round === round);
    if (!b) throw new Error(`round ${round} is not public yet`);
    return b;
  };
  return {
    options: { disableBeaconVerification: false, noCache: true, chainVerificationParams: { chainHash: DRAND_QUICKNET.chainHash, publicKey: DRAND_QUICKNET.publicKey } },
    chain: () => ({ baseUrl: "offline", info: async () => defaultChainInfo }),
    latest: async () => beacons[beacons.length - 1] ?? find(-1),
    get: async (round: number) => find(round),
  } as unknown as ChainClient;
}

/** tlock-js logs every beacon it receives; keep test output clean. */
async function quietly<T>(f: () => Promise<T>): Promise<T> {
  const log = console.log;
  console.log = () => {};
  try {
    return await f();
  } finally {
    console.log = log;
  }
}

export function offlineTimeLock(beacons: readonly Beacon[] = []): TimeLock {
  const client = offlineClient(beacons);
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

/** A real quicknet beacon (round 1000000, 2023-09-27T08:29:24Z), published by drand, used by the letter vectors. */
export const QUICKNET_BEACON_1000000: Beacon = {
  round: 1000000,
  randomness: "b22aad4794f7451896f7a371aa46106fd84d919f3f569acd5b2fddf1d1440af3",
  signature: "83ad29e4c409f9470fc2ef02f90214df49e02b441a1a241a82d622d9f608ef98fd8b11a029f1bee9d9e83b45088abe72",
};
