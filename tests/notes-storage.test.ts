import { describe, expect, it } from "vitest";
import { performAddNote, performDeleteNote, performEditNote } from "@/lib/notes-actions";
import { EMPTY_NOTES, emptyDraft, draftFromNote } from "@/lib/notes";
import {
  interpretNotesSnapshot,
  NOTES_LOADING,
  NOTES_READ_ERROR,
  NOTES_STORAGE_KEY,
  readNotesSnapshot,
  saveNotesData,
} from "@/lib/notes-storage";
import { computeStats } from "@/lib/stats";
import { interpretSnapshot, readSnapshot, STORAGE_KEY } from "@/lib/storage";
import { SAMPLE_JSON, TODAY } from "./helpers";
import { MemoryStorage } from "./memory-storage";
import { devNote, draft, errorNote, learnNote, notesData, NOW } from "./notes-helpers";

function loadNotes(storage: MemoryStorage) {
  return interpretNotesSnapshot(readNotesSnapshot(() => storage));
}

function current(storage: MemoryStorage) {
  const state = loadNotes(storage);
  if (state.status === "ready") return { data: state.data, raw: state.raw };
  if (state.status === "empty") return { data: EMPTY_NOTES, raw: null };
  throw new Error(`unexpected ${state.status}`);
}

describe("読み込み", () => {
  it("キーなしは empty（正常）", () => {
    expect(loadNotes(new MemoryStorage())).toEqual({ status: "empty" });
  });

  it("サーバー側は loading、getItem の例外は readFailed", () => {
    expect(interpretNotesSnapshot(NOTES_LOADING)).toEqual({ status: "loading" });
    const storage = new MemoryStorage();
    storage.failGet = true;
    expect(readNotesSnapshot(() => storage)).toBe(NOTES_READ_ERROR);
    expect(loadNotes(storage)).toEqual({ status: "error", reason: "readFailed" });
  });

  it("3種類を読み込み、余分な項目は無視する。未来の日付は保持する", () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      extra: 1,
      notes: [{ ...errorNote(), extra: 1 }, devNote({ date: "2027-01-01" }), learnNote()],
    });
    const state = loadNotes(new MemoryStorage({ [NOTES_STORAGE_KEY]: raw }));
    expect(state).toEqual({ status: "ready", raw, data: notesData(errorNote(), devNote({ date: "2027-01-01" }), learnNote()) });
  });
});

describe("NT14: 破損・不正型・未知バージョン（自動で消さない）", () => {
  const ok = { schemaVersion: 1, notes: [errorNote()] };
  it.each([
    ["JSON破損", "{", "invalidJson"],
    ["配列", "[]", "invalidShape"],
    ["未知のバージョン", JSON.stringify({ ...ok, schemaVersion: 2 }), "unsupportedVersion"],
    ["バージョンが文字列", JSON.stringify({ ...ok, schemaVersion: "1" }), "invalidShape"],
    ["notesがない", JSON.stringify({ schemaVersion: 1 }), "invalidShape"],
    ["未知の種類", JSON.stringify({ schemaVersion: 1, notes: [{ ...errorNote(), type: "memo" }] }), "invalidShape"],
    ["必須本文が空", JSON.stringify({ schemaVersion: 1, notes: [errorNote({ errorText: " " })] }), "invalidShape"],
    ["本文が5,001文字", JSON.stringify({ schemaVersion: 1, notes: [learnNote({ body: "x".repeat(5001) })] }), "invalidShape"],
    ["タイトル81文字", JSON.stringify({ schemaVersion: 1, notes: [learnNote({ title: "あ".repeat(81) })] }), "invalidShape"],
    ["実在しない日付", JSON.stringify({ schemaVersion: 1, notes: [learnNote({ date: "2026-02-30" })] }), "invalidShape"],
    ["作成日時が不正", JSON.stringify({ schemaVersion: 1, notes: [learnNote({ createdAt: "昨日" })] }), "invalidShape"],
    ["完了が真偽値でない", JSON.stringify({ schemaVersion: 1, notes: [{ ...devNote(), remainingDone: "no" }] }), "invalidShape"],
    ["IDの重複", JSON.stringify({ schemaVersion: 1, notes: [errorNote(), learnNote({ id: "e1" })] }), "invalidShape"],
  ])("%s → %s、保存データはそのまま", (_label, raw, reason) => {
    const storage = new MemoryStorage({ [NOTES_STORAGE_KEY]: raw });
    expect(loadNotes(storage)).toEqual({ status: "error", reason });
    expect(storage.peek(NOTES_STORAGE_KEY)).toBe(raw);
    expect(storage.setCalls).toBe(0);
  });

  it("ノートが壊れていても習慣は読み込め、記録できる状態のまま", () => {
    const storage = new MemoryStorage({ [STORAGE_KEY]: SAMPLE_JSON, [NOTES_STORAGE_KEY]: "{broken" });
    expect(loadNotes(storage).status).toBe("error");
    expect(interpretSnapshot(readSnapshot(() => storage)).status).toBe("ready");
  });

  it("習慣が壊れていてもノートは読み込める", () => {
    const raw = JSON.stringify(notesData(errorNote()));
    const storage = new MemoryStorage({ [STORAGE_KEY]: "{broken", [NOTES_STORAGE_KEY]: raw });
    expect(interpretSnapshot(readSnapshot(() => storage)).status).toBe("error");
    expect(loadNotes(storage).status).toBe("ready");
  });
});

describe("保存", () => {
  it("NT06: 保存した内容を読み直すと同じ（再読み込み後の復元）", () => {
    const storage = new MemoryStorage();
    const data = notesData(errorNote(), devNote(), learnNote());
    const result = saveNotesData(() => storage, data, null);
    expect(result.ok).toBe(true);
    expect(loadNotes(storage)).toMatchObject({ status: "ready", data });
  });

  it("登録した記録は、読み込み後に別の記録を保存しても文字列が変わらない（項目の並びが同じ）", () => {
    const storage = new MemoryStorage();
    const getStorage = () => storage;
    performAddNote({ ...current(storage), getStorage, draft: draft(), today: TODAY, nowIso: NOW, id: "a" });
    const first = storage.peek(NOTES_STORAGE_KEY);
    performAddNote({ ...current(storage), getStorage, draft: draft({ title: "2件目" }), today: TODAY, nowIso: NOW, id: "b" });
    const second = JSON.parse(storage.peek(NOTES_STORAGE_KEY) ?? "");
    expect(JSON.stringify(second.notes[1])).toBe(JSON.stringify(JSON.parse(first ?? "").notes[0]));
  });

  it("NT14: 書き込み失敗時は既存データを保持し、saveFailed を返す", () => {
    const raw = JSON.stringify(notesData(errorNote()));
    const storage = new MemoryStorage({ [NOTES_STORAGE_KEY]: raw });
    storage.failSet = true;
    const outcome = performAddNote({
      ...current(storage),
      getStorage: () => storage,
      draft: draft(),
      today: TODAY,
      nowIso: NOW,
      id: "new",
    });
    expect(outcome).toEqual({ kind: "saveFailed" });
    expect(storage.peek(NOTES_STORAGE_KEY)).toBe(raw);
  });

  it("別タブで変更されていたら上書きしない（conflict）", () => {
    const storage = new MemoryStorage();
    const before = current(storage);
    storage.externalWrite(NOTES_STORAGE_KEY, JSON.stringify(notesData(learnNote())));
    const outcome = performAddNote({ ...before, getStorage: () => storage, draft: draft(), today: TODAY, nowIso: NOW, id: "x" });
    expect(outcome).toEqual({ kind: "conflict" });
    expect(current(storage).data.notes.map((n) => n.id)).toEqual(["l1"]);
  });

  it("入力に誤りがあれば保存しない", () => {
    const storage = new MemoryStorage();
    const outcome = performAddNote({
      ...current(storage),
      getStorage: () => storage,
      draft: emptyDraft(),
      today: TODAY,
      nowIso: NOW,
      id: "x",
    });
    expect(outcome.kind).toBe("invalid");
    expect(storage.setCalls).toBe(0);
  });
});

describe("NT15: 既存の restart:v1 は変わらない", () => {
  it("ノートの登録・編集・削除の前後で、restart:v1 の文字列と集計が同じ", () => {
    const storage = new MemoryStorage({ [STORAGE_KEY]: SAMPLE_JSON });
    const habitBefore = interpretSnapshot(readSnapshot(() => storage));
    if (habitBefore.status !== "ready") throw new Error("habit not ready");
    const statsBefore = computeStats(habitBefore.data, TODAY);
    const getStorage = () => storage;

    expect(performAddNote({ ...current(storage), getStorage, draft: draft(), today: TODAY, nowIso: NOW, id: "n1" })).toEqual({
      kind: "saved",
    });
    const added = current(storage);
    const editDraft = { ...draftFromNote(added.data.notes[0]), title: "直した" };
    expect(performEditNote({ ...added, getStorage, id: "n1", draft: editDraft, today: TODAY, nowIso: NOW })).toEqual({
      kind: "saved",
    });
    expect(current(storage).data.notes[0].title).toBe("直した");
    expect(performDeleteNote({ ...current(storage), getStorage, id: "n1" })).toEqual({ kind: "saved" });
    expect(current(storage).data.notes).toEqual([]);

    expect(storage.peek(STORAGE_KEY)).toBe(SAMPLE_JSON);
    const habitAfter = interpretSnapshot(readSnapshot(() => storage));
    if (habitAfter.status !== "ready") throw new Error("habit not ready");
    expect(computeStats(habitAfter.data, TODAY)).toEqual(statsBefore);
  });
});

describe("NT05: 編集・削除は対象だけ変わる", () => {
  it("編集は対象の1件だけ、他はそのまま", () => {
    const data = notesData(errorNote(), devNote(), learnNote());
    const storage = new MemoryStorage({ [NOTES_STORAGE_KEY]: JSON.stringify(data) });
    const ctx = current(storage);
    const outcome = performEditNote({
      ...ctx,
      getStorage: () => storage,
      id: "d1",
      draft: { ...draftFromNote(devNote()), remaining: "テストを書く" },
      today: TODAY,
      nowIso: NOW,
    });
    expect(outcome).toEqual({ kind: "saved" });
    const after = current(storage).data.notes;
    expect(after[0]).toEqual(errorNote());
    expect(after[2]).toEqual(learnNote());
    expect(after[1]).toMatchObject({ id: "d1", remaining: "テストを書く", updatedAt: NOW, createdAt: devNote().createdAt });
  });

  it("編集で種類は変わらない（フォームの種類を変えても元の種類で検証・保存）", () => {
    const storage = new MemoryStorage({ [NOTES_STORAGE_KEY]: JSON.stringify(notesData(errorNote())) });
    const outcome = performEditNote({
      ...current(storage),
      getStorage: () => storage,
      id: "e1",
      draft: { ...draftFromNote(errorNote()), type: "learn", body: "b" },
      today: TODAY,
      nowIso: NOW,
    });
    expect(outcome).toEqual({ kind: "saved" });
    expect(current(storage).data.notes[0]).toEqual({ ...errorNote(), updatedAt: NOW });
  });

  it("表示中にない記録の編集・削除は conflict（保存しない）", () => {
    const storage = new MemoryStorage();
    const ctx = current(storage);
    expect(performDeleteNote({ ...ctx, getStorage: () => storage, id: "none" })).toEqual({ kind: "conflict" });
    expect(
      performEditNote({ ...ctx, getStorage: () => storage, id: "none", draft: draft(), today: TODAY, nowIso: NOW }),
    ).toEqual({ kind: "conflict" });
    expect(storage.setCalls).toBe(0);
  });
});
