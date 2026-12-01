/** Humanity Memory Protocol version 2 (docs/specification/HMP-2.md). */

export * from "./constants.js";
export * from "./event.js";
export * from "./sets.js";
export * from "./interpret.js";
export * from "./archive.js";
export * from "./letter.js";
export * from "./messaging.js";

// Shared primitives that HMP 2 clients need, re-exported so that browsers can import only the HMP 2 entry point.
export { generateKeyPair, keyPairFromSecret, keyIdOf, isPublicKey, type KeyPair } from "../keys.js";
export { canonicalize, parseStrictJson } from "../jcs.js";
