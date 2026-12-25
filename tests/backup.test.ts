import { describe, expect, it } from "vitest";
import {
  backupFileName,
  BACKUP_MAX_BYTES,
  parseBackup,
  planExport,
  readStoredRaws,
  restoreBackup,
  serializeBackup,
  summarizeBackup,
  type Backup,
} from "@/lib/backup";
import { NOTES_STORAGE_KEY, parseNotesData } from "@/lib/notes-storage";
import { STORAGE_KEY } from "@/lib/storage";
import { SAMPLE_JSON } from "./helpers";
import { MemoryStorage } from "./memory-storage";
import { devNote, errorNote, learnNote, notesData, NOW } from "./notes-helpers";

/** アプリが保存する形（読み込み時に作り直した項目の並び）にそろえたノートの保存文字列 */
function canonicalNotes(...notes: Parameters<typeof notesData>): string {
  const parsed = parseNotesData(JSON.stringify(notesData(...notes)));
  if (!parsed.ok) throw new Error(parsed.reason);
  return JSON.stringify(parsed.data);
}
const NOTES_JSON = canonicalNotes(errorNote(), devNote(), learnNote());

function both() {
  return new MemoryStorage({ [STORAGE_KEY]: SAMPLE_JSON, [NOTES_STORAGE_KEY]: NOTES_JSON });
}

function exported(storage: MemoryStorage): string {
  const plan = planExport(() => storage, NOW);
  if (!plan.ok) throw new Error(plan.reason);
  return serializeBackup(plan.backup);
}

function parsed(text: string): Backup {
  const result = parseBackup(text);
  if (!result.ok) throw new Error(result.reason);
  return result.backup;
}

describe("書き出し", () => {
  it("習慣とノートを1つの JSON にする。ファイル名は restart-backup-YYYY-MM-DD.json", () => {
    const value = JSON.parse(exported(both()));
    expect(value).toEqual({
      format: "restart-backup",
      version: 1,
      exportedAt: NOW,
      habit: JSON.parse(SAMPLE_JSON),
      notes: JSON.parse(NOTES_JSON),
    });
    expect(backupFileName("2027-01-09")).toBe("restart-backup-2027-01-09.json");
  });

  it("片方が壊れていたら含めず、そのことを返す。未登録は none", () => {
    const broken = new MemoryStorage({ [STORAGE_KEY]: "{", [NOTES_STORAGE_KEY]: NOTES_JSON });
    const plan = planExport(() => broken, NOW);
    expect(plan).toMatchObject({ ok: true, backup: { habit: null }, excluded: { habit: "broken", notes: null } });
    const onlyHabit = planExport(() => new MemoryStorage({ [STORAGE_KEY]: SAMPLE_JSON }), NOW);
    expect(onlyHabit).toMatchObject({ ok: true, backup: { notes: null }, excluded: { habit: null, notes: "none" } });
  });

  it("どちらも含められなければ書き出さない", () => {
    expect(planExport(() => new MemoryStorage(), NOW)).toEqual({ ok: false, reason: "nothing" });
    const storage = new MemoryStorage();
    storage.failGet = true;
    expect(planExport(() => storage, NOW)).toEqual({ ok: false, reason: "readFailed" });
  });

  it("書き出しは保存データを変更しない", () => {
    const storage = both();
    exported(storage);
    expect(storage.setCalls).toBe(0);
  });
});

describe("NT11: 書き出し → データ消去 → 読み込み", () => {
  it("習慣とノートが元の文字列に戻る", () => {
    const text = exported(both());
    const empty = new MemoryStorage();
    const expected = readStoredRaws(() => empty);
    expect(expected).toEqual({ habit: null, notes: null });
    expect(restoreBackup(() => empty, parsed(text), expected!)).toEqual({ ok: true });
    expect(empty.peek(STORAGE_KEY)).toBe(SAMPLE_JSON);
    expect(empty.peek(NOTES_STORAGE_KEY)).toBe(NOTES_JSON);
  });

  it("確認画面用に、習慣名とノート件数を返す", () => {
    expect(summarizeBackup(parsed(exported(both())))).toEqual({
      exportedAt: NOW,
      habitName: "毎日10分読書する",
      noteCount: 3,
    });
  });

  it("全置き換え（結合しない）", () => {
    const text = exported(both());
    const storage = new MemoryStorage({ [NOTES_STORAGE_KEY]: JSON.stringify(notesData(learnNote({ id: "other" }))) });
    restoreBackup(() => storage, parsed(text), readStoredRaws(() => storage)!);
    expect(JSON.parse(storage.peek(NOTES_STORAGE_KEY)!).notes.map((n: { id: string }) => n.id)).toEqual(["e1", "d1", "l1"]);
  });

  it("バックアップ側が null の項目は、現在のデータを変更しない", () => {
    const text = exported(new MemoryStorage({ [NOTES_STORAGE_KEY]: NOTES_JSON }));
    const storage = new MemoryStorage({ [STORAGE_KEY]: SAMPLE_JSON });
    expect(restoreBackup(() => storage, parsed(text), readStoredRaws(() => storage)!)).toEqual({ ok: true });
    expect(storage.peek(STORAGE_KEY)).toBe(SAMPLE_JSON);
    expect(storage.peek(NOTES_STORAGE_KEY)).toBe(NOTES_JSON);
    expect(storage.setCalls).toBe(1);
  });

  it("現在のデータが壊れていても復元できる", () => {
    const text = exported(both());
    const storage = new MemoryStorage({ [STORAGE_KEY]: "{broken", [NOTES_STORAGE_KEY]: "[]" });
    expect(restoreBackup(() => storage, parsed(text), readStoredRaws(() => storage)!)).toEqual({ ok: true });
    expect(storage.peek(STORAGE_KEY)).toBe(SAMPLE_JSON);
  });

  it("確認中に別タブで変更されていたら中止し、何も書き込まない", () => {
    const storage = both();
    const expected = readStoredRaws(() => storage)!;
    storage.externalWrite(NOTES_STORAGE_KEY, JSON.stringify(notesData()));
    expect(restoreBackup(() => storage, parsed(exported(both())), expected)).toEqual({ ok: false, reason: "conflict" });
    expect(storage.setCalls).toBe(0);
  });
});

describe("NT12: 不正なファイルは拒否し、現在のデータは変わらない", () => {
  const valid = JSON.parse(exported(both()));
  it.each([
    ["壊れたJSON", "{not json", "invalidJson"],
    ["配列", "[]", "notBackup"],
    ["別形式（習慣の保存データそのもの）", SAMPLE_JSON, "notBackup"],
    ["形式名が違う", JSON.stringify({ ...valid, format: "other" }), "notBackup"],
    ["未知の版", JSON.stringify({ ...valid, version: 2 }), "unsupportedVersion"],
    ["版が文字列", JSON.stringify({ ...valid, version: "1" }), "notBackup"],
    ["書き出し日時が不正", JSON.stringify({ ...valid, exportedAt: "きのう" }), "notBackup"],
    ["notes の項目がない", JSON.stringify({ ...valid, notes: undefined }), "notBackup"],
    ["習慣が不正", JSON.stringify({ ...valid, habit: { ...valid.habit, records: { "2026-02-30": "achieved" } } }), "invalidHabit"],
    ["ノートが不正", JSON.stringify({ ...valid, notes: { schemaVersion: 1, notes: [{ id: "x" }] } }), "invalidNotes"],
    ["ノートの版が未知", JSON.stringify({ ...valid, notes: { schemaVersion: 9, notes: [] } }), "invalidNotes"],
    ["両方 null", JSON.stringify({ ...valid, habit: null, notes: null }), "empty"],
  ])("%s → %s", (_label, text, reason) => {
    expect(parseBackup(text)).toEqual({ ok: false, reason });
  });

  it("大きすぎるファイルは読まない", () => {
    expect(parseBackup("{}", BACKUP_MAX_BYTES + 1)).toEqual({ ok: false, reason: "tooLarge" });
  });

  it("余分な項目は無視し、未来の日付の記録は保持する", () => {
    const text = JSON.stringify({ ...valid, extra: 1, notes: notesData(devNote({ date: "2030-01-01" })) });
    expect(parsed(text).notes?.notes[0].date).toBe("2030-01-01");
    expect(parsed(text)).not.toHaveProperty("extra");
  });
});

describe("NT13: 2つ目の書き込みが失敗したら両方とも元に戻す", () => {
  it("ノートは書けたが習慣で失敗 → ノートも元の文字列に戻す", () => {
    const old = JSON.stringify(notesData(learnNote({ id: "old" })));
    const storage = new MemoryStorage({ [STORAGE_KEY]: SAMPLE_JSON, [NOTES_STORAGE_KEY]: old });
    const backup = parsed(exported(both()));
    backup.habit = { ...backup.habit!, habit: { ...backup.habit!.habit, name: "別の習慣" } };
    storage.failSetOn.add(2);
    expect(restoreBackup(() => storage, backup, readStoredRaws(() => storage)!)).toEqual({ ok: false, reason: "writeFailed" });
    expect(storage.peek(NOTES_STORAGE_KEY)).toBe(old);
    expect(storage.peek(STORAGE_KEY)).toBe(SAMPLE_JSON);
  });

  it("ノートのキーがなかった場合は、キーなしの状態に戻す", () => {
    const storage = new MemoryStorage({ [STORAGE_KEY]: "{broken" });
    storage.failSetOn.add(2);
    expect(restoreBackup(() => storage, parsed(exported(both())), readStoredRaws(() => storage)!)).toEqual({
      ok: false,
      reason: "writeFailed",
    });
    expect(storage.peek(NOTES_STORAGE_KEY)).toBeNull();
    expect(storage.peek(STORAGE_KEY)).toBe("{broken");
    expect(storage.removeCalls).toBe(1);
  });

  it("1つ目（ノート）で失敗したら、習慣には触れない", () => {
    const storage = new MemoryStorage({ [STORAGE_KEY]: "{broken" });
    storage.failSetOn.add(1);
    expect(restoreBackup(() => storage, parsed(exported(both())), readStoredRaws(() => storage)!)).toEqual({
      ok: false,
      reason: "writeFailed",
    });
    expect(storage.setCalls).toBe(1);
    expect(storage.peek(STORAGE_KEY)).toBe("{broken");
  });

  it("元に戻す書き込みも失敗したら rollbackFailed として明示する", () => {
    const old = JSON.stringify(notesData(learnNote({ id: "old" })));
    const storage = new MemoryStorage({ [STORAGE_KEY]: SAMPLE_JSON, [NOTES_STORAGE_KEY]: old });
    const backup = parsed(exported(both()));
    backup.habit = { ...backup.habit!, habit: { ...backup.habit!.habit, name: "別の習慣" } };
    storage.failSetOn.add(2);
    storage.failSetOn.add(3);
    expect(restoreBackup(() => storage, backup, readStoredRaws(() => storage)!)).toEqual({ ok: false, reason: "rollbackFailed" });
  });

  it("キーを消して戻す処理が失敗した場合も rollbackFailed", () => {
    const storage = new MemoryStorage();
    storage.failSetOn.add(2);
    storage.failRemove = true;
    expect(restoreBackup(() => storage, parsed(exported(both())), { habit: null, notes: null })).toEqual({
      ok: false,
      reason: "rollbackFailed",
    });
  });

  it("読み込めない場合は何もしない", () => {
    const storage = both();
    storage.failGet = true;
    expect(readStoredRaws(() => storage)).toBeNull();
    expect(restoreBackup(() => storage, parsed(exported(both())), { habit: null, notes: null })).toEqual({
      ok: false,
      reason: "readFailed",
    });
    expect(storage.setCalls).toBe(0);
  });
});
