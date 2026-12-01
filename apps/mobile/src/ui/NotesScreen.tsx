import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Note } from "../logic/notes";
import { shareTextFile } from "../platform/device";
import { Button, Empty, HeaderAction, Icon, Notice, Screen, Segmented, Sheet, useTheme, confirmAlert } from "./components";
import { LettersPane } from "./LettersPane";
import { PROVIDER_NAME } from "./CloudSheet";
import { useApp } from "./context";
import { formatDate } from "./format";
import { useNav, type NoteSeed } from "./nav";
import { RADIUS, S, TYPE } from "./theme";

function PrivateMark({ letters = false }: { letters?: boolean }) {
  const { t, cloud } = useApp();
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Icon name="lock-closed" size={14} color={theme.text2} />
      <Text style={[TYPE.secondary, { color: theme.text2, marginLeft: 6 }]}>{letters ? t("letters.sealedMark") : cloud.provider ? t("notes.privateCloud", { provider: t(PROVIDER_NAME[cloud.provider]) }) : t("notes.privateShort")}</Text>
    </View>
  );
}

export function NotesScreen() {
  const { notes, t, locale, dataVersion } = useApp();
  const { noteSeed, setNoteSeed, letterRef, letterSeed } = useNav();
  const [mode, setMode] = useState<"notes" | "letters">("notes");
  const [composingLetter, setComposingLetter] = useState(false);
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const [list, setList] = useState<Note[]>([]);
  const [total, setTotal] = useState(0);
  const [editing, setEditing] = useState<{ note: Note | null; seed?: NoteSeed } | null>(null);

  const reload = useCallback(() => {
    notes.list(query).then(setList, () => setList([]));
    notes.list().then((all) => setTotal(all.length), () => setTotal(0));
  }, [notes, query]);
  useEffect(reload, [reload, dataVersion]);

  useEffect(() => {
    if (letterRef !== null) setMode("letters");
  }, [letterRef]);
  useEffect(() => {
    if (letterSeed !== null) {
      setEditing(null);
      setMode("letters");
      setComposingLetter(true);
    }
  }, [letterSeed]);

  // Text handed over from Write ("Keep it private instead") or shared into the app opens as a new private note.
  useEffect(() => {
    if (noteSeed !== null) {
      setMode("notes");
      setEditing({ note: null, seed: noteSeed });
      setNoteSeed(null);
    }
  }, [noteSeed, setNoteSeed]);

  const exportMenu = () =>
    confirmAlert(t("notes.export"), undefined, [
      { text: t("notes.exportJson"), onPress: () => void notes.exportJson().then((s) => shareTextFile(`humanity-notes-${new Date().toISOString().slice(0, 10)}.json`, s, "application/json")) },
      { text: t("notes.exportMarkdown"), onPress: () => void notes.exportMarkdown().then((s) => shareTextFile(`humanity-notes-${new Date().toISOString().slice(0, 10)}.md`, s, "text/markdown")) },
      { text: t("common.cancel"), style: "cancel" },
    ]);

  return (
    <>
      <Screen title={t("notes.title")} subtitle={<PrivateMark letters={mode === "letters"} />} right={<HeaderAction label={t("notes.newShort")} icon="add" onPress={() => (mode === "notes" ? setEditing({ note: null }) : setComposingLetter(true))} />}>
        <Segmented
          options={[
            { value: "notes", label: t("notes.segNotes") },
            { value: "letters", label: t("notes.segLetters") },
          ]}
          value={mode}
          onChange={setMode}
        />
        {mode === "letters" ? <LettersPane composing={composingLetter} setComposing={setComposingLetter} /> : null}
        {mode === "notes" && total > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: theme.surface1, borderRadius: RADIUS.control, paddingHorizontal: S.md, minHeight: 44, marginBottom: S.lg }}>
            <Icon name="search" size={18} color={theme.text3} />
            <TextInput
              accessibilityLabel={t("notes.search")}
              placeholder={t("notes.search")}
              placeholderTextColor={theme.text3}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              returnKeyType="search"
              clearButtonMode="while-editing"
              style={[TYPE.body, { flex: 1, color: theme.text, marginLeft: S.sm, paddingVertical: S.sm }]}
            />
          </View>
        ) : null}
        {mode === "notes" && total === 0 ? <Empty action={<Button full={false} center label={t("notes.new")} icon="add" onPress={() => setEditing({ note: null })} />}>{t("notes.empty")}</Empty> : null}
        {mode === "notes" && total > 0 && list.length === 0 ? <Text style={[TYPE.body, { color: theme.text2 }]}>{t("notes.noResults", { query: query.trim() })}</Text> : null}
        {mode === "notes" && list.length > 0 ? (
          <View style={{ backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline, overflow: "hidden" }}>
            {list.map((n, i) => (
              <Pressable
                key={n.id}
                accessibilityRole="button"
                accessibilityLabel={`${t("notes.editorTitle")}, ${n.title || t("notes.untitled")}, ${t("notes.edited", { date: formatDate(n.updated_at, locale) })}`}
                onPress={() => setEditing({ note: n })}
                style={({ pressed }) => [{ paddingHorizontal: S.lg, paddingVertical: S.md, minHeight: 52, justifyContent: "center" }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }, pressed && { backgroundColor: theme.surface1 }]}
              >
                <View style={{ flexDirection: "row", alignItems: "baseline" }}>
                  <Text numberOfLines={1} style={[TYPE.body, { color: theme.text, fontWeight: "600", flex: 1 }]}>
                    {n.title || n.body.split("\n")[0] || t("notes.untitled")}
                  </Text>
                  <Text style={[TYPE.meta, { color: theme.text3, marginLeft: S.sm }]}>{formatDate(n.updated_at, locale, false)}</Text>
                </View>
                {n.title && n.body ? (
                  <Text numberOfLines={2} style={[TYPE.secondary, { color: theme.text2, marginTop: 2 }]}>
                    {n.body}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </View>
        ) : null}
        {mode === "notes" && total > 0 ? (
          <View style={{ marginTop: S.lg }}>
            <Button kind="plain" icon="share-outline" label={t("notes.export")} onPress={exportMenu} full={false} />
          </View>
        ) : null}
      </Screen>
      {editing ? <NoteEditor note={editing.note} seed={editing.seed} onDone={() => (setEditing(null), reload())} /> : null}
    </>
  );
}

function NoteEditor({ note, seed, onDone }: { note: Note | null; seed?: NoteSeed; onDone: () => void }) {
  const { notes, t, syncCloud } = useApp();
  const { setLetterSeed } = useNav();
  const theme = useTheme();
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? seed?.text ?? "");
  const dirty = note ? title !== note.title || body !== note.body : title.trim() !== "" || body.trim() !== "";

  const save = async () => {
    if (note) await notes.update(note.id, title, body);
    else if (title.trim() || body.trim()) await notes.create(title, body);
    onDone();
    void syncCloud();
  };
  const close = () => {
    if (!dirty) return onDone();
    confirmAlert(t("notes.discardTitle"), undefined, [
      { text: t("notes.keepEditing"), style: "cancel" },
      { text: t("notes.discard"), style: "destructive", onPress: onDone },
    ]);
  };
  const remove = () =>
    confirmAlert(t("notes.deleteConfirm"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void notes.remove(note!.id).then(() => (onDone(), void syncCloud())) },
    ]);

  return (
    <Sheet
      visible
      onClose={close}
      title={t("notes.editorTitle")}
      closeLabel={t("common.cancel")}
      right={
        <Pressable accessibilityRole="button" accessibilityLabel={t("common.save")} onPress={() => void save()} hitSlop={8} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: S.sm }}>
          <Text style={{ color: theme.accentText, fontSize: 17, fontWeight: "600" }}>{t("common.save")}</Text>
        </Pressable>
      }
    >
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
        <PrivateMark />
        {seed ? (
          <View style={{ marginTop: S.md }}>
            <Notice>{t(seed.from === "share" ? "notes.fromShare" : "notes.fromWrite")}</Notice>
          </View>
        ) : null}
        <TextInput
          accessibilityLabel={t("notes.titleLabel")}
          placeholder={t("notes.titleLabel")}
          placeholderTextColor={theme.text3}
          value={title}
          onChangeText={setTitle}
          maxLength={200}
          style={[TYPE.title, { color: theme.text, marginTop: S.lg, paddingVertical: S.sm }]}
        />
        <TextInput
          accessibilityLabel={t("notes.bodyLabel")}
          placeholder={t("notes.bodyLabel")}
          placeholderTextColor={theme.text3}
          value={body}
          onChangeText={setBody}
          multiline
          autoFocus={!note && !seed}
          style={[TYPE.body, { color: theme.text, minHeight: 280, textAlignVertical: "top", paddingVertical: S.sm }]}
        />
        {body.trim() ? (
          <View style={{ marginTop: S.xl }}>
            <Button
              kind="secondary"
              label={t("notes.toLetter")}
              icon="mail-outline"
              onPress={() => {
                // The letter carries a copy of the text; the note itself stays as it is (saved first if changed).
                void save().then(() => setLetterSeed(title.trim() ? `${title.trim()}\n\n${body.trim()}` : body.trim()));
              }}
            />
          </View>
        ) : null}
        {note ? (
          <View style={{ marginTop: S.sm }}>
            <Button kind="danger" label={t("common.delete")} onPress={remove} />
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
