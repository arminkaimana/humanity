import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, FlatList, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { MessengerError, parseContactLink, type Chat, type ChatMessage, type ContactCard, type Device, type FileInfo, type Messenger, type OutgoingFile } from "@humanity/messenger";
import { AttachError, imageUri, pickFile, pickPhoto, shareFile } from "../platform/attach";
import { Button, Empty, Field, Group, HeaderAction, Icon, Loading, Notice, P, Row, Screen, SectionLabel, Sheet, confirmAlert, useTheme } from "./components";
import { useApp } from "./context";
import { formatDate } from "./format";
import { useNav } from "./nav";
import { Qr } from "./Qr";
import { askForNotifications, notifyPermission } from "../platform/notify";
import { MONO, RADIUS, S, TYPE } from "./theme";

const POLL_MS = 8000;

/** A short, readable fingerprint of a messaging key, for people not saved as contacts. */
export function keyCode(key: string): string {
  return key.replace(/[-_]/g, "").slice(0, 8).toUpperCase().replace(/(.{4})/, "$1-");
}

/** Names for keys: saved contact names, else "bot"/"unknown" with a fingerprint. */
function useNames(m: Messenger | null, version: number) {
  const [names, setNames] = useState<Record<string, { name: string | null; bot: boolean }>>({});
  const resolve = useCallback(
    async (keys: string[]) => {
      if (!m) return;
      const out: Record<string, { name: string | null; bot: boolean }> = {};
      for (const k of keys) out[k] = { name: await m.contactName(k), bot: (await m.roleOf(k)) === "bot" };
      setNames((prev) => ({ ...prev, ...out }));
    },
    [m],
  );
  void version;
  return { names, resolve };
}

/** The messenger (HIP-0003): conversations with people and bots, end-to-end encrypted with MLS and carried by HMP. */
export function ChatsScreen() {
  const { messenger, syncChats, chatsVersion, t } = useApp();
  const { tab, contactRef, setContactRef, chatRef, setChatRef } = useNav();
  const theme = useTheme();
  const m = messenger.state === "ok" ? messenger.value : null;
  const [chats, setChats] = useState<Chat[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"card" | "add" | null>(null);
  const [addText, setAddText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { names, resolve } = useNames(m, chatsVersion);

  const reload = useCallback(() => {
    if (!m) return;
    m.chats().then((list) => {
      setChats(list);
      void resolve([...new Set(list.flatMap((c) => c.members))]);
    }, () => setChats([]));
  }, [m, resolve]);
  useEffect(reload, [reload, chatsVersion]);

  // New messages are read while this screen is visible and the app is in front.
  useEffect(() => {
    if (tab !== "chats" || !m) return;
    const tick = () => void syncChats().catch((e: Error) => setError(e.message));
    tick();
    const timer = setInterval(() => AppState.currentState === "active" && tick(), POLL_MS);
    return () => clearInterval(timer);
  }, [tab, m, syncChats]);

  useEffect(() => {
    if (chatRef !== null) {
      setOpen(chatRef);
      setChatRef(null);
    }
  }, [chatRef, setChatRef]);

  // Once there is a chat, ask whether new messages may be shown as notifications (once; the system remembers).
  useEffect(() => {
    if (chats.length > 0) void notifyPermission().then((p) => p === "undetermined" && askForNotifications());
  }, [chats.length]);

  useEffect(() => {
    if (contactRef !== null) {
      setAddText(contactRef);
      setSheet("add");
      setContactRef(null);
    }
  }, [contactRef, setContactRef]);

  const title = (c: Chat) => c.title ?? (c.members.map((k) => names[k]?.name ?? keyCode(k)).join(", ") || t("chats.justYou"));

  return (
    <>
      <Screen
        title={t("chats.title")}
        subtitle={
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Icon name="lock-closed" size={14} color={theme.text2} />
            <Text style={[TYPE.secondary, { color: theme.text2, marginLeft: 6, flex: 1 }]}>{t("chats.subtitle")}</Text>
          </View>
        }
        right={<HeaderAction label={t("chats.new")} icon="person-add-outline" onPress={() => (setAddText(""), setSheet("add"))} />}
      >
        {messenger.state === "loading" ? <Loading label={t("common.loading")} /> : null}
        {messenger.state === "error" ? <Notice kind="error">{t("common.error", { message: messenger.error })}</Notice> : null}
        {error ? <Notice kind="warning">{t("chats.offline")}</Notice> : null}
        {m && chats.length === 0 ? <Empty action={<Button full={false} center label={t("chats.myCard")} icon="qr-code-outline" onPress={() => setSheet("card")} />}>{t("chats.empty")}</Empty> : null}
        {chats.length > 0 ? (
          <View style={{ backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline, overflow: "hidden" }}>
            {chats.map((c, i) => {
              const bot = c.members.some((k) => names[k]?.bot);
              return (
                <Pressable
                  key={c.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${title(c)}${bot ? `, ${t("chats.hasBot")}` : ""}${c.last?.kind === "text" ? `, ${c.last.text}` : ""}`}
                  onPress={() => setOpen(c.id)}
                  style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", paddingHorizontal: S.lg, paddingVertical: S.md, minHeight: 64 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }, pressed && { backgroundColor: theme.surface1 }]}
                >
                  <Icon name={c.members.length > 1 ? "people-outline" : bot ? "hardware-chip-outline" : "person-outline"} size={22} color={theme.text2} />
                  <View style={{ flex: 1, marginLeft: S.md }}>
                    <Text numberOfLines={1} style={[TYPE.body, { color: theme.text, fontWeight: "600" }]}>
                      {title(c)}
                    </Text>
                    <Text numberOfLines={1} style={[TYPE.meta, { color: theme.text3, marginTop: 2 }]}>
                      {c.ended ? t(c.ended === "left" ? "chats.endedLeft" : "chats.endedRemoved") : c.waiting ? t("chats.waiting") : c.last?.kind === "text" ? `${c.last.mine ? `${t("chats.you")}: ` : ""}${c.last.text || (c.last.file ? t(c.last.file.mime.startsWith("image/") ? "chats.photo" : "chats.file") : "")}` : t("chats.noMessages")}
                    </Text>
                  </View>
                  <Icon name="chevron-forward" size={16} color={theme.text3} />
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {m && chats.length > 0 ? (
          <View style={{ marginTop: S.lg }}>
            <Button kind="secondary" label={t("chats.myCard")} icon="qr-code-outline" onPress={() => setSheet("card")} />
          </View>
        ) : null}
        <P tone="tertiary" size="meta" style={{ marginTop: S.lg }}>
          {t("chats.notAudited")}
        </P>
      </Screen>
      {m && sheet === "card" ? <CardSheet m={m} onClose={() => setSheet(null)} /> : null}
      {m && sheet === "add" ? (
        <AddSheet
          m={m}
          initial={addText}
          onClose={(chat) => {
            setSheet(null);
            reload();
            if (chat) setOpen(chat);
          }}
        />
      ) : null}
      {m && open ? <ChatSheet m={m} chatId={open} names={names} resolve={resolve} onClose={() => (setOpen(null), reload())} /> : null}
    </>
  );
}

function CardSheet({ m, onClose }: { m: Messenger; onClose: () => void }) {
  const { t } = useApp();
  const theme = useTheme();
  const link = m.link();
  return (
    <Sheet visible onClose={onClose} title={t("chats.myCard")} closeLabel={t("common.done")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        <P tone="secondary">{t("chats.cardLead")}</P>
        <View style={{ marginVertical: S.lg }}>
          <Qr value={link} label={t("chats.qrLabel")} />
        </View>
        <Text selectable style={{ fontFamily: MONO, fontSize: 13, color: theme.text2, textAlign: "center", marginBottom: S.lg }}>
          {keyCode(m.me)}
        </Text>
        <Button label={t("chats.shareCard")} icon="share-outline" onPress={() => void Share.share({ message: t("chats.shareText", { link }) }).catch(() => {})} />
        <P tone="tertiary" size="meta" style={{ marginTop: S.lg }}>
          {t("chats.cardNote")}
        </P>
        <DevicesGroup m={m} />
      </ScrollView>
    </Sheet>
  );
}

/** A photo shown in the message, or a file with its name and size; tapping either opens the share sheet. */
function FileBubble({ m, file, mine }: { m: Messenger; file: FileInfo; mine: boolean }) {
  const { t } = useApp();
  const theme = useTheme();
  const [uri, setUri] = useState<string | null>(null);
  const image = file.mime.startsWith("image/") && /^image\/(jpeg|png|gif|webp|heic)$/.test(file.mime);
  useEffect(() => {
    if (!file.ready || !image) return;
    let live = true;
    void m.fileData(file.id).then((b) => live && b && setUri(imageUri(file.mime, b)));
    return () => {
      live = false;
    };
  }, [m, file.id, file.ready, file.mime, image]);
  const color = mine ? theme.bg : theme.text;
  const open = () => void m.fileData(file.id).then((b) => b && shareFile(file.name, file.mime, b)).catch(() => {});
  if (!file.ready)
    return (
      <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: S.xs }}>
        <Icon name="cloud-download-outline" size={20} color={color} />
        <Text style={[TYPE.secondary, { color, marginLeft: S.sm }]}>{t("chats.fileArriving")}</Text>
      </View>
    );
  if (image && uri) {
    const w = Math.min(240, file.width ?? 240);
    const h = file.width && file.height ? Math.round((w * file.height) / file.width) : 180;
    return (
      <Pressable accessibilityRole="imagebutton" accessibilityLabel={t("chats.photo")} accessibilityHint={t("chats.fileShare")} onPress={open} style={{ marginHorizontal: -S.sm, marginTop: -2 }}>
        <Image source={{ uri }} style={{ width: w, height: Math.min(h, 320), borderRadius: 12 }} resizeMode="cover" />
      </Pressable>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityHint={t("chats.fileShare")} onPress={open} style={{ flexDirection: "row", alignItems: "center", paddingVertical: S.xs, minHeight: 44 }}>
      <Icon name="document-outline" size={24} color={color} />
      <View style={{ marginLeft: S.sm, flexShrink: 1 }}>
        <Text numberOfLines={1} style={[TYPE.body, { color }]}>
          {file.name}
        </Text>
        <Text style={[TYPE.meta, { color, opacity: 0.75 }]}>{formatSize(file.size)}</Text>
      </View>
    </Pressable>
  );
}

const formatSize = (n: number) => (n < 1000 ? `${n} B` : n < 1_000_000 ? `${Math.round(n / 1000)} KB` : `${(n / 1_000_000).toFixed(1)} MB`);

/** This person's devices: the same card and chats on each; a lost one can be removed from every chat. */
function DevicesGroup({ m }: { m: Messenger }) {
  const { t, locale } = useApp();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => void m.devices().then(setDevices, () => setError(t("chats.offline"))), [m, t]);
  useEffect(load, [load]);
  const retire = (d: Device) =>
    confirmAlert(t("chats.devices.remove"), t("chats.devices.removeConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("chats.devices.remove"),
        style: "destructive",
        onPress: () =>
          void m.retireDevice(d.id).then(
            (n) => setError(n === 0 ? t("chats.devices.noChats") : null),
            () => setError(t("chats.offline")),
          ),
      },
    ]);
  return (
    <View style={{ marginTop: S.xl }}>
      <Group label={t("chats.devices.title")} footer={t("chats.devices.footer")}>
        {devices === null && !error ? <Loading label={t("common.loading")} /> : null}
        {(devices ?? []).map((d) =>
          d.current ? (
            <Row key={d.id} label={t("chats.devices.this")} icon="phone-portrait-outline" />
          ) : (
            <Row key={d.id} label={t("chats.devices.other")} detail={t("chats.devices.seen", { date: formatDate(d.seen, locale) })} icon="laptop-outline" destructive onPress={() => retire(d)} hint={t("chats.devices.remove")} />
          ),
        )}
        {error ? <Notice kind="error">{error}</Notice> : null}
      </Group>
    </View>
  );
}

function AddSheet({ m, initial, onClose }: { m: Messenger; initial: string; onClose: (chat: string | null) => void }) {
  const { t, chatsChanged } = useApp();
  const [text, setText] = useState(initial);
  const [name, setName] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const card: ContactCard | null = parseContactLink(text);
  const self = card?.key === m.me;

  const start = async () => {
    if (!card) return setError(t("chats.badCard"));
    if (self) return setError(t("chats.ownCard"));
    if (!name.trim()) return setError(t("chats.nameNeeded"));
    setWorking(true);
    setError(null);
    try {
      await m.saveContact(card, name);
      const existing = (await m.chats()).find((c) => !c.ended && c.members.length === 1 && c.members[0] === card.key);
      const chat = existing?.id ?? (await m.createChat([card.key]));
      chatsChanged();
      onClose(chat);
    } catch (e) {
      setError(e instanceof MessengerError && e.code === "no_key_package" ? t("chats.noKeyPackage") : t("chats.offline"));
    } finally {
      setWorking(false);
    }
  };
  return (
    <Sheet visible onClose={() => onClose(null)} title={t("chats.new")} closeLabel={t("common.cancel")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
        <P tone="secondary">{t("chats.addLead")}</P>
        <Field label={t("chats.cardField")} value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} multiline style={{ fontFamily: MONO, minHeight: 80, textAlignVertical: "top" }} />
        {card && !self ? <Notice>{t("chats.cardOk", { code: keyCode(card.key) })}</Notice> : null}
        <Field label={t("chats.nameField")} help={t("chats.nameHelp")} value={name} onChangeText={setName} maxLength={64} />
        {error ? <Notice kind="error">{error}</Notice> : null}
        {working ? <Loading label={t("chats.starting")} /> : <Button label={t("chats.start")} icon="chatbubbles-outline" onPress={() => void start()} />}
      </ScrollView>
    </Sheet>
  );
}

type Names = Record<string, { name: string | null; bot: boolean }>;

function ChatSheet({ m, chatId, names, resolve, onClose }: { m: Messenger; chatId: string; names: Names; resolve: (keys: string[]) => Promise<void>; onClose: () => void }) {
  const { t, locale, chatsVersion, chatsChanged } = useApp();
  const theme = useTheme();
  const [chat, setChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const list = useRef<FlatList<ChatMessage>>(null);

  const reload = useCallback(() => {
    void m.chats().then((all) => {
      const found = all.find((c) => c.id === chatId) ?? null;
      setChat(found);
      // The names of this chat's members, even when the list behind it has not caught up yet (a chat just started).
      if (found) void resolve(found.members);
    });
    void m.messages(chatId).then(setMessages);
  }, [m, chatId, resolve]);
  useEffect(reload, [reload, chatsVersion]);

  const who = (k: string) => (k === m.me ? t("chats.you") : (names[k]?.name ?? `${names[k]?.bot ? t("chats.bot") : t("chats.unknown")} ${keyCode(k)}`));
  const bots = (chat?.members ?? []).filter((k) => names[k]?.bot);
  const title = chat ? (chat.title ?? (chat.members.map(who).join(", ") || t("chats.justYou"))) : "";
  const ended = chat?.ended ?? null;

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setError(null);
    try {
      await m.sendText(chatId, text);
      setDraft("");
      reload();
      chatsChanged();
    } catch (e) {
      setError(e instanceof MessengerError && e.code === "too_long" ? t("chats.tooLong") : t("chats.notSent"));
    } finally {
      setSending(false);
    }
  };
  const sendAttachment = async (pick: () => Promise<OutgoingFile | null>) => {
    setError(null);
    let file: OutgoingFile | null;
    try {
      file = await pick();
    } catch (e) {
      return setError(e instanceof AttachError && e.code === "too_large" ? t("chats.fileTooLarge") : t("chats.fileUnreadable"));
    }
    if (!file) return;
    setSending(true);
    try {
      await m.sendFile(chatId, { ...file, caption: draft.trim() });
      setDraft("");
      reload();
      chatsChanged();
    } catch (e) {
      setError(e instanceof MessengerError && e.code === "file_too_large" ? t("chats.fileTooLarge") : t("chats.notSent"));
    } finally {
      setSending(false);
    }
  };
  // The choice is shown in the chat itself, not in an alert: on iOS a picker presented right after an alert closes
  // ends up in the alert's hidden window.
  const [attaching, setAttaching] = useState(false);
  const attach = () => setAttaching((a) => !a);
  const choose = (pick: () => Promise<OutgoingFile | null>) => {
    setAttaching(false);
    void sendAttachment(pick);
  };
  const forget = () =>
    confirmAlert(t("chats.forget"), t("chats.forgetConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void m.forgetChat(chatId).then(() => (chatsChanged(), onClose())) },
    ]);
  const leave = () =>
    confirmAlert(t("chats.leave"), t("chats.leaveConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("chats.leave"),
        style: "destructive",
        onPress: () =>
          void m.leave(chatId).then(
            () => (reload(), chatsChanged()),
            () => setError(t("chats.notSent")),
          ),
      },
    ]);
  const menu = () =>
    confirmAlert(title, undefined, [
      ...(ended ? [] : [{ text: t("chats.members"), onPress: () => setMembersOpen(true) }, { text: t("chats.leave"), style: "destructive" as const, onPress: leave }]),
      { text: t("chats.forget"), style: "destructive", onPress: forget },
      { text: t("common.cancel"), style: "cancel" },
    ]);

  const system = (x: ChatMessage): string => {
    const name = who(x.about ?? x.from);
    if (x.kind === "joined") return t("chats.sys.joined", { name });
    if (x.kind === "left") return x.about === m.me ? t("chats.sys.youLeft") : t("chats.sys.left", { name });
    return x.about === m.me ? t("chats.sys.youRemoved") : t("chats.sys.removed", { name });
  };

  return (
    <Sheet visible onClose={onClose} title={title} closeLabel={t("common.done")} right={<HeaderAction label={t("chats.more")} icon="ellipsis-horizontal-circle-outline" onPress={menu} />}>
      {/* Android draws edge to edge inside sheets, so the window does not resize for the keyboard; padding is needed there too. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={Platform.OS === "ios" ? 56 : 0}>
        {bots.length > 0 && !ended ? (
          <View style={{ paddingHorizontal: S.lg, paddingTop: S.md }}>
            <Notice kind="warning">{t("chats.botWarning", { names: bots.map(who).join(", ") })}</Notice>
          </View>
        ) : null}
        <FlatList
          ref={list}
          data={messages}
          keyExtractor={(x) => x.id}
          contentContainerStyle={{ padding: S.lg }}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={<P tone="tertiary">{t("chats.noMessages")}</P>}
          renderItem={({ item }) =>
            item.kind !== "text" ? (
              <Text accessibilityRole="text" style={[TYPE.meta, { color: theme.text3, textAlign: "center", marginVertical: S.sm }]}>
                {system(item)}
              </Text>
            ) : (
              <View style={{ alignItems: item.mine ? "flex-end" : "flex-start", marginBottom: S.sm }}>
                {!item.mine && (chat?.members.length ?? 0) > 1 ? <Text style={[TYPE.meta, { color: theme.text3, marginBottom: 2 }]}>{who(item.from)}</Text> : null}
                <View style={{ maxWidth: "82%", backgroundColor: item.mine ? theme.accent : theme.surface2, borderRadius: 16, paddingHorizontal: S.md, paddingVertical: S.sm }}>
                  {item.file ? <FileBubble m={m} file={item.file} mine={item.mine} /> : null}
                  {item.text ? (
                    <Text selectable style={[TYPE.body, { color: item.mine ? theme.bg : theme.text, marginTop: item.file ? S.xs : 0 }]}>
                      {item.text}
                    </Text>
                  ) : null}
                </View>
                <Text style={[TYPE.meta, { color: theme.text3, marginTop: 2, fontSize: 11 }]}>{formatDate(item.at, locale)}</Text>
              </View>
            )
          }
        />
        {error ? (
          <View style={{ paddingHorizontal: S.lg }}>
            <Notice kind="error">{error}</Notice>
          </View>
        ) : null}
        {attaching && !ended && !chat?.waiting ? (
          <View style={{ paddingHorizontal: S.lg, paddingTop: S.md, borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }}>
            <P tone="tertiary" size="meta">
              {t("chats.attachNote")}
            </P>
            <View style={{ flexDirection: "row", gap: S.sm, marginTop: S.sm }}>
              <View style={{ flex: 1 }}>
                <Button label={t("chats.attachPhoto")} icon="image-outline" kind="secondary" onPress={() => choose(pickPhoto)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label={t("chats.attachFile")} icon="document-outline" kind="secondary" onPress={() => choose(pickFile)} />
              </View>
            </View>
          </View>
        ) : null}
        {ended || chat?.waiting ? (
          <View style={{ padding: S.lg, borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }}>
            <P tone="secondary" size="secondary">
              {ended ? t(ended === "left" ? "chats.endedLeftLong" : "chats.endedRemovedLong") : t("chats.waitingLong")}
            </P>
          </View>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "flex-end", padding: S.md, borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }}>
            <Pressable accessibilityRole="button" accessibilityLabel={t("chats.attach")} disabled={sending} onPress={attach} style={{ marginRight: S.xs, minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", opacity: sending ? 0.4 : 1 }}>
              <Icon name={attaching ? "close" : "attach"} size={26} color={theme.accentText} />
            </Pressable>
            <TextInput
              accessibilityLabel={t("chats.messageField")}
              placeholder={t("chats.messageField")}
              placeholderTextColor={theme.text3}
              value={draft}
              onChangeText={setDraft}
              multiline
              maxLength={4000}
              style={[TYPE.body, { flex: 1, color: theme.text, backgroundColor: theme.surface2, borderRadius: 18, paddingHorizontal: S.md, paddingTop: 10, paddingBottom: 10, maxHeight: 140 }]}
            />
            <Pressable accessibilityRole="button" accessibilityLabel={t("chats.send")} disabled={sending || !draft.trim()} onPress={() => void send()} style={{ marginLeft: S.sm, minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", opacity: sending || !draft.trim() ? 0.4 : 1 }}>
              <Icon name="arrow-up-circle" size={34} color={theme.accentText} />
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>
      {membersOpen && chat ? <MembersSheet m={m} chat={chat} who={who} names={names} onClose={() => (setMembersOpen(false), reload(), chatsChanged())} /> : null}
    </Sheet>
  );
}

/** Members of a chat. The committer (at first the creator) adds and removes people; everyone sees who is in it. */
function MembersSheet({ m, chat, who, names, onClose }: { m: Messenger; chat: Chat; who: (k: string) => string; names: Names; onClose: () => void }) {
  const { t } = useApp();
  const [contacts, setContacts] = useState<{ key: string; name: string }[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void m.contacts().then((all) => setContacts(all.filter((c) => !chat.members.includes(c.key))));
  }, [m, chat.members]);

  const run = async (f: () => Promise<void>) => {
    setWorking(true);
    setError(null);
    try {
      await f();
      onClose();
    } catch (e) {
      setError(e instanceof MessengerError && e.code === "no_key_package" ? t("chats.noKeyPackage") : t("chats.notSent"));
    } finally {
      setWorking(false);
    }
  };
  const remove = (k: string) =>
    confirmAlert(t("chats.removeMember"), t("chats.removeConfirm", { name: who(k) }), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("chats.removeMember"), style: "destructive", onPress: () => void run(() => m.removeMembers(chat.id, [k])) },
    ]);
  const block = (k: string) =>
    confirmAlert(t("chats.block"), t("chats.blockConfirm", { name: who(k) }), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("chats.block"), style: "destructive", onPress: () => void run(() => m.block(k)) },
    ]);
  const actions = (k: string) =>
    confirmAlert(who(k), undefined, [
      ...(chat.owner ? [{ text: t("chats.removeMember"), style: "destructive" as const, onPress: () => remove(k) }] : []),
      { text: t("chats.block"), style: "destructive" as const, onPress: () => block(k) },
      { text: t("common.cancel"), style: "cancel" as const },
    ]);

  return (
    <Sheet visible onClose={onClose} title={t("chats.members")} closeLabel={t("common.done")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        <Group>
          <Row label={t("chats.you")} icon="person-circle-outline" value={chat.owner ? t("chats.committer") : undefined} />
          {chat.members.map((k) => (
            <Row key={k} label={who(k)} detail={names[k]?.bot ? t("chats.botDetail") : keyCode(k)} icon={names[k]?.bot ? "hardware-chip-outline" : "person-outline"} onPress={() => actions(k)} hint={chat.owner ? `${t("chats.removeMember")}, ${t("chats.block")}` : t("chats.block")} />
          ))}
        </Group>
        <P tone="tertiary" size="meta">
          {chat.owner ? t("chats.ownerNote") : t("chats.notOwnerNote")}
        </P>
        {chat.owner ? (
          <>
            <SectionLabel>{t("chats.addPeople")}</SectionLabel>
            {contacts.length === 0 ? (
              <P tone="secondary" size="secondary">
                {t("chats.noContactsToAdd")}
              </P>
            ) : (
              <Group>
                {contacts.map((c) => (
                  <Row key={c.key} label={c.name} detail={keyCode(c.key)} icon="person-add-outline" onPress={() => void run(() => m.addMembers(chat.id, [c.key]))} />
                ))}
              </Group>
            )}
          </>
        ) : null}
        {error ? <Notice kind="error">{error}</Notice> : null}
        {working ? <Loading label={t("chats.updating")} /> : null}
      </ScrollView>
    </Sheet>
  );
}
