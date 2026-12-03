/** Author key files, in the same format as the command-line tool (`humanity key generate`). */
import { v2 } from "../relay";

export interface KeyFile {
  type: "hmp-composite-secret-key";
  label: string;
  secret_key: string;
  public_key: string;
  key_id: string;
  created_at: string;
  warning: string;
}

export function keyFileFor(key: v2.KeyPair, label: string): KeyFile {
  return {
    type: "hmp-composite-secret-key",
    label,
    secret_key: key.secretKey,
    public_key: key.publicKey,
    key_id: key.keyId,
    created_at: new Date().toISOString(),
    warning: "SECRET. Anyone holding this file can sign with this key. Never commit, upload or archive it.",
  };
}

/** Parses a key file and checks that the secret and public key belong together. */
export function parseKeyFile(text: string): v2.KeyPair {
  const value = v2.parseStrictJson(text) as Partial<KeyFile>;
  if (value?.type !== "hmp-composite-secret-key" || typeof value.secret_key !== "string") throw new Error("not_a_key_file");
  const pair = v2.keyPairFromSecret(value.secret_key);
  if (value.public_key && value.public_key !== pair.publicKey) throw new Error("key_mismatch");
  return pair;
}

export function download(name: string, text: string, type = "application/json"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
