/**
 * What the app checks while it is closed, and what it tells the person about it. Run by the background task
 * (platform/background.ts) and testable without a phone.
 *
 * - New chat messages: read from the relay and decrypted on the phone. A notification names the chat (the contact's
 *   name saved on this phone, or "a new chat") and never shows the text, so nothing private appears on a locked
 *   screen.
 * - Letters: those whose 24-hour hold has ended are sent, and received letters whose date has come are opened.
 *
 * Nothing is sent to any push service: the phone asks the relay itself, as often as the system allows.
 */
import type { Messenger } from "@humanity/messenger";
import type * as v2 from "@humanity/protocol/v2";
import type { ReceivedLettersStore, SealedLettersStore } from "./sealed";
import type { RelayClient } from "./relay";

export interface InboxNotice {
  /** What the notification is about: a chat (by identifier) or opened letters. */
  kind: "chat" | "letters" | "sent";
  chat?: string;
  /** Who wrote: the name saved on this phone, or null when the sender is not a saved contact. */
  name: string | null;
  count: number;
}

/** One check. Failures of one part do not stop the others; everything is retried on the next run. */
export async function checkInbox(parts: {
  messenger: Messenger | null;
  sealed: SealedLettersStore;
  received: ReceivedLettersStore;
  relay: RelayClient;
  timeLock: v2.TimeLock;
}): Promise<{ notices: InboxNotice[]; errors: string[] }> {
  const notices: InboxNotice[] = [];
  const errors: string[] = [];

  if (parts.messenger) {
    try {
      const { joined, received } = await parts.messenger.sync();
      const byChat = new Map<string, { from: string; count: number }>();
      for (const { chat, message } of received) {
        if (message.mine || message.kind !== "text") continue;
        const entry = byChat.get(chat) ?? { from: message.from, count: 0 };
        entry.count++;
        entry.from = message.from;
        byChat.set(chat, entry);
      }
      if (joined.length) {
        // A new chat without messages yet: name it after the member who added this phone, if saved as a contact.
        const chats = await parts.messenger.chats();
        for (const chat of joined) if (!byChat.has(chat)) byChat.set(chat, { from: chats.find((c) => c.id === chat)?.members[0] ?? "", count: 0 });
      }
      for (const [chat, { from, count }] of byChat) {
        notices.push({ kind: "chat", chat, name: from ? await parts.messenger.contactName(from) : null, count });
      }
      await parts.messenger.publishKeyPackages();
    } catch (e) {
      errors.push(`chats: ${(e as Error).message}`);
    }
  }

  try {
    const due = await parts.sealed.due();
    if (due.length) {
      const network = (await parts.relay.info()).network;
      let sent = 0;
      for (const l of due) if (l.network === network && (await parts.sealed.publish(l.id, parts.relay)).state === "published") sent++;
      if (sent) notices.push({ kind: "sent", name: null, count: sent });
    }
  } catch (e) {
    errors.push(`sending letters: ${(e as Error).message}`);
  }

  try {
    const opened = await parts.received.openDue(parts.timeLock);
    if (opened) notices.push({ kind: "letters", name: null, count: opened });
  } catch (e) {
    errors.push(`opening letters: ${(e as Error).message}`);
  }

  return { notices, errors };
}

/** Text of a notification, in the person's language. No message text, ever. */
export function noticeText(n: InboxNotice, t: (key: "notify.title" | "notify.chat" | "notify.chatUnknown" | "notify.newChat" | "notify.newChatFrom" | "notify.letters" | "notify.sent", vars?: Record<string, string | number>) => string): { title: string; body: string } {
  const title = t("notify.title");
  if (n.kind === "letters") return { title, body: t("notify.letters", { n: n.count }) };
  if (n.kind === "sent") return { title, body: t("notify.sent", { n: n.count }) };
  if (n.count === 0) return { title, body: n.name ? t("notify.newChatFrom", { name: n.name }) : t("notify.newChat") };
  return { title, body: n.name ? t("notify.chat", { name: n.name, n: n.count }) : t("notify.chatUnknown", { n: n.count }) };
}
