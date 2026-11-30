/**
 * Runtime gaps between Hermes and what @humanity/protocol expects. Loaded before anything else.
 * The protocol draws randomness (keys, nonces) from crypto.getRandomValues; expo-crypto provides it from the OS.
 */
import { getRandomValues } from "expo-crypto";

const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (!g.crypto) g.crypto = {};
if (typeof g.crypto.getRandomValues !== "function") g.crypto.getRandomValues = getRandomValues;
