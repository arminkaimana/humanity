/** Protocol functions used by the CLI, re-exported in one place. */
import { generateKeyPair, type KeyPair } from "@humanity/protocol";
export * from "@humanity/protocol";
export function generateAuthorKey(): KeyPair {
  return generateKeyPair();
}
