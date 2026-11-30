import { useCallback, useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import type { Note } from "../logic/notes";
import { shareTextFile } from "../platform/device";
import { Button, Card, Field, H1, Notice, P, Row, Screen, useTheme } from "./components";
import { useApp } from "./context";
import { formatDate } from "./format";

export function NotesScreen() {
  const { notes, t, locale } = useApp();
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const [list, setList] = useState<Note[]>([]);
  const [editing, setEditing] = useState<Note | "new" | null>(null);

  const reload = useCallback(() => {
    notes.list(query).then(setList, () => setList([]));
  }, [notes, query]);
  useEffect(reload, [reload]);

  if (editing) return <NoteEditor note={editing === "new" ? null : editing} onDone={() => (setEditing(null), reload())} />;

  const exportAs = async (kind: "json" | "md") => {
    const day = new Date().toISOString().slice(0, 10);
    if (kind === "json") await shareTextFile(`humanity-notes-${day}.json`, await notes.exportJson(), "application/json");
    else await shareTextFile(`humanity-notes-${day}.md`, await notes.exportMarkdown(), "text/markdown");
  };

  return (
    <Screen>
      <H1>{t("notes.title")}</H1>
      <Notice>{t("notes.private")}</Notice>
      <Field label={t("notes.search")} value={query} onChangeText={setQuery} autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing" />
      <Row>
        <Button label={t("notes.new")} onPress={() => setEditing("new")} />
      </Row>
      {list.length === 0 ? <P muted>{query.trim() ? t("notes.noResults", { query: query.trim() }) : t("notes.empty")}</P> : null}
      {list.map((n) => (
        <Card key={n.id} onPress={() => setEditing(n)} label={n.title || t("notes.untitled")}>
          <Text style={{ color: theme.text, fontSize: 17, fontWeight: "600", marginBottom: 4 }}>{n.title || t("notes.untitled")}</Text>
          <Text numberOfLines={2} style={{ color: theme.muted, fontSize: 15 }}>
            {n.body}
          </Text>
          <Text style={{ color: theme.muted, fontSize: 13, marginTop: 6 }}>{t("notes.edited", { date: formatDate(n.updated_at, locale) })}</Text>
        </Card>
      ))}
      {list.length > 0 && !query ? (
        <View style={{ marginTop: 8 }}>
          <Row>
            <Button kind="secondary" label={t("notes.exportJson")} onPress={() => void exportAs("json")} />
            <Button kind="secondary" label={t("notes.exportMarkdown")} onPress={() => void exportAs("md")} />
          </Row>
        </View>
      ) : null}
    </Screen>
  );
}

function NoteEditor({ note, onDone }: { note: Note | null; onDone: () => void }) {
  const { notes, t } = useApp();
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const save = async () => {
    if (note) await notes.update(note.id, title, body);
    else if (title.trim() || body.trim()) await notes.create(title, body);
    onDone();
  };
  const remove = () => {
    if (!note) return onDone();
    Alert.alert(t("notes.deleteConfirm"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void notes.remove(note.id).then(onDone) },
    ]);
  };
  return (
    <Screen>
      <Notice>{t("notes.private")}</Notice>
      <Field label={t("notes.titleLabel")} value={title} onChangeText={setTitle} maxLength={200} />
      <Field label={t("notes.bodyLabel")} value={body} onChangeText={setBody} multiline autoFocus={!note} />
      <Row>
        <Button label={t("common.save")} onPress={() => void save()} />
        <Button kind="secondary" label={t("common.cancel")} onPress={onDone} />
        {note ? <Button kind="danger" label={t("common.delete")} onPress={remove} /> : null}
      </Row>
    </Screen>
  );
}
