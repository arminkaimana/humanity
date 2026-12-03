/**
 * Choosing what to send in a chat. Photos are made smaller on the phone first (longest side 1600 points, JPEG), so
 * that a photo is a few parts on the relay rather than many; other files are sent as they are, up to the messenger's
 * limit. Nothing leaves the phone here.
 */
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { SaveFormat, manipulateAsync } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import { fromBase64url, toBase64url } from "@humanity/protocol";
import { MAX_FILE_BYTES, type OutgoingFile } from "@humanity/messenger";

export class AttachError extends Error {
  constructor(readonly code: "too_large" | "unreadable") {
    super(code);
  }
}

const fromBase64 = (b64: string) => fromBase64url(b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));

/** Lets the person pick a photo; returns it ready to send, or null when they cancelled. */
export async function pickPhoto(): Promise<OutgoingFile | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1, allowsMultipleSelection: false, exif: false });
  if (r.canceled || !r.assets[0]) return null;
  const a = r.assets[0];
  const longest = Math.max(a.width, a.height);
  // Smaller steps until the photo fits; a photo of normal detail fits at the first.
  for (const [side, compress] of [[1600, 0.7], [1280, 0.6], [960, 0.5], [720, 0.45]] as const) {
    const scale = longest > side ? side / longest : 1;
    const out = await manipulateAsync(a.uri, scale < 1 ? [{ resize: { width: Math.round(a.width * scale), height: Math.round(a.height * scale) } }] : [], { compress, format: SaveFormat.JPEG, base64: true });
    if (!out.base64) throw new AttachError("unreadable");
    const bytes = fromBase64(out.base64);
    if (bytes.length <= MAX_FILE_BYTES) return { name: "photo.jpg", mime: "image/jpeg", bytes, width: out.width, height: out.height };
  }
  throw new AttachError("too_large");
}

/** Lets the person pick any file up to the limit; returns it, or null when they cancelled. */
export async function pickFile(): Promise<OutgoingFile | null> {
  const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
  if (r.canceled || !r.assets[0]) return null;
  const a = r.assets[0];
  if (a.size !== undefined && a.size > MAX_FILE_BYTES) throw new AttachError("too_large");
  const bytes = await new File(a.uri).bytes();
  if (bytes.length > MAX_FILE_BYTES) throw new AttachError("too_large");
  return { name: a.name, mime: a.mimeType ?? "application/octet-stream", bytes };
}

/** A data URI for showing a received photo. */
export function imageUri(mime: string, bytes: Uint8Array): string {
  const b64 = toBase64url(bytes).replace(/-/g, "+").replace(/_/g, "/");
  return `data:${mime};base64,${b64}${"=".repeat((4 - (b64.length % 4)) % 4)}`;
}

/** Opens the system share sheet for a file from a chat, to save or open it elsewhere. */
export async function shareFile(name: string, mime: string, bytes: Uint8Array): Promise<void> {
  const file = new File(Paths.cache, name.replace(/[^\w.\- ]+/g, "_") || "file");
  file.create({ overwrite: true });
  file.write(bytes);
  await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: name });
}
