import { NOTES_STORAGE_KEY, parseNotesData, parseNotesValue } from "@/lib/notes-storage";
import { parseRestartData, STORAGE_KEY } from "@/lib/storage";
import type { NotesData } from "@/types/notes";
import type { DayKey, RestartData } from "@/types/restart";

/**
 * バックアップ（N-08）。習慣（restart:v1）とノート（restart:notes:v1）を1つの JSON にする。
 * 読み込みは全置き換え（結合しない）。null の項目は現在のデータを変更しない。
 */
export const BACKUP_FORMAT = "restart-backup";
export const BACKUP_VERSION = 1;
/** localStorage の上限（約5MB）を大きく超えるファイルは読まない */
export const BACKUP_MAX_BYTES = 10 * 1024 * 1024;

export type Backup = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  habit: RestartData | null;
  notes: NotesData | null;
};

/** 書き込みに削除も使う（ノートのキーがなかった状態へ戻すため）。習慣側の StorageLike とは別に定義する */
export type BackupStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// ---- 書き出し ----

/** 書き出しに含めなかった理由。none はキーなし（未登録・未保存） */
export type ExcludedReason = "none" | "broken";

export type ExportPlan =
  | { ok: true; backup: Backup; excluded: { habit: ExcludedReason | null; notes: ExcludedReason | null } }
  | { ok: false; reason: "nothing" | "readFailed" };

function readRaw(storage: BackupStorage, key: string): { ok: true; raw: string | null } | { ok: false } {
  try {
    return { ok: true, raw: storage.getItem(key) };
  } catch {
    return { ok: false };
  }
}

/**
 * 現在のデータから書き出す内容を作る。壊れている方は含めず、そのことを excluded で返す。
 * 両方とも含められなければ書き出さない。
 */
export function planExport(getStorage: () => BackupStorage, exportedAt: string): ExportPlan {
  let storage: BackupStorage;
  try {
    storage = getStorage();
  } catch {
    return { ok: false, reason: "readFailed" };
  }
  const habitRaw = readRaw(storage, STORAGE_KEY);
  const notesRaw = readRaw(storage, NOTES_STORAGE_KEY);
  if (!habitRaw.ok && !notesRaw.ok) return { ok: false, reason: "readFailed" };

  let habit: RestartData | null = null;
  let habitExcluded: ExcludedReason | null = null;
  if (!habitRaw.ok) habitExcluded = "broken";
  else if (habitRaw.raw === null) habitExcluded = "none";
  else {
    const parsed = parseRestartData(habitRaw.raw);
    if (parsed.ok) habit = parsed.data;
    else habitExcluded = "broken";
  }

  let notes: NotesData | null = null;
  let notesExcluded: ExcludedReason | null = null;
  if (!notesRaw.ok) notesExcluded = "broken";
  else if (notesRaw.raw === null) notesExcluded = "none";
  else {
    const parsed = parseNotesData(notesRaw.raw);
    if (parsed.ok) notes = parsed.data;
    else notesExcluded = "broken";
  }

  if (!habit && !notes) return { ok: false, reason: "nothing" };
  return {
    ok: true,
    backup: { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt, habit, notes },
    excluded: { habit: habitExcluded, notes: notesExcluded },
  };
}

export function serializeBackup(backup: Backup): string {
  return JSON.stringify(backup, null, 2);
}

export function backupFileName(today: DayKey): string {
  return `restart-backup-${today}.json`;
}

// ---- 読み込み（検証） ----

export type BackupParseError =
  | "tooLarge"
  | "invalidJson"
  | "notBackup"
  | "unsupportedVersion"
  | "invalidHabit"
  | "invalidNotes"
  | "empty";

export type BackupSummary = {
  exportedAt: string;
  habitName: string | null;
  noteCount: number | null;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** ファイル全体を検証する。1か所でも不正なら全体を拒否する（何も書き込まない） */
export function parseBackup(text: string, byteLength: number = text.length): { ok: true; backup: Backup } | { ok: false; reason: BackupParseError } {
  if (byteLength > BACKUP_MAX_BYTES) return { ok: false, reason: "tooLarge" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalidJson" };
  }
  if (!isPlainObject(value) || value.format !== BACKUP_FORMAT) return { ok: false, reason: "notBackup" };
  if (value.version !== BACKUP_VERSION) {
    return { ok: false, reason: typeof value.version === "number" ? "unsupportedVersion" : "notBackup" };
  }
  if (typeof value.exportedAt !== "string" || Number.isNaN(Date.parse(value.exportedAt))) {
    return { ok: false, reason: "notBackup" };
  }
  if (!("habit" in value) || !("notes" in value)) return { ok: false, reason: "notBackup" };

  let habit: RestartData | null = null;
  if (value.habit !== null) {
    // 習慣の検証は lib/storage.ts と同じ関数を通す（文字列にしてから検証する）
    const parsed = parseRestartData(JSON.stringify(value.habit));
    if (!parsed.ok) return { ok: false, reason: "invalidHabit" };
    habit = parsed.data;
  }
  let notes: NotesData | null = null;
  if (value.notes !== null) {
    const parsed = parseNotesValue(value.notes);
    if (!parsed.ok) return { ok: false, reason: "invalidNotes" };
    notes = parsed.data;
  }
  if (!habit && !notes) return { ok: false, reason: "empty" };
  return { ok: true, backup: { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: value.exportedAt, habit, notes } };
}

export function summarizeBackup(backup: Backup): BackupSummary {
  return {
    exportedAt: backup.exportedAt,
    habitName: backup.habit ? backup.habit.habit.name : null,
    noteCount: backup.notes ? backup.notes.notes.length : null,
  };
}

// ---- 読み込み（書き込み） ----

/** 確認画面を出した時点の保存文字列。復元の直前に読み直し、違えば中止する（別タブの変更） */
export type StoredRaws = { habit: string | null; notes: string | null };

export function readStoredRaws(getStorage: () => BackupStorage): StoredRaws | null {
  try {
    const storage = getStorage();
    return { habit: storage.getItem(STORAGE_KEY), notes: storage.getItem(NOTES_STORAGE_KEY) };
  } catch {
    return null;
  }
}

export type RestoreResult =
  | { ok: true }
  /** 読み込めない・別タブで変更された・書き込みに失敗して元に戻した：いずれも現在のデータは変わっていない */
  | { ok: false; reason: "readFailed" | "conflict" | "writeFailed" }
  /** 書き込みに失敗し、元に戻すこともできなかった：一部だけ置き換わっている可能性がある */
  | { ok: false; reason: "rollbackFailed" };

function restoreRaw(storage: BackupStorage, key: string, raw: string | null): void {
  if (raw === null) storage.removeItem(key);
  else storage.setItem(key, raw);
}

/**
 * 全置き換えで復元する。書き込みはノート → 習慣の順（容量不足が起きやすいノートで失敗すれば、習慣に触れない）。
 * 2つ目で失敗したら、両方を確認時の内容に戻す。
 */
export function restoreBackup(getStorage: () => BackupStorage, backup: Backup, expected: StoredRaws): RestoreResult {
  let storage: BackupStorage;
  let current: StoredRaws;
  try {
    storage = getStorage();
    current = { habit: storage.getItem(STORAGE_KEY), notes: storage.getItem(NOTES_STORAGE_KEY) };
  } catch {
    return { ok: false, reason: "readFailed" };
  }
  if (current.habit !== expected.habit || current.notes !== expected.notes) return { ok: false, reason: "conflict" };

  const writes: Array<{ key: string; raw: string; previous: string | null }> = [];
  if (backup.notes) writes.push({ key: NOTES_STORAGE_KEY, raw: JSON.stringify(backup.notes), previous: current.notes });
  if (backup.habit) writes.push({ key: STORAGE_KEY, raw: JSON.stringify(backup.habit), previous: current.habit });

  const done: typeof writes = [];
  for (const write of writes) {
    try {
      storage.setItem(write.key, write.raw);
      done.push(write);
    } catch {
      // 失敗した書き込み自体も、念のため元の値に戻す（部分的な書き込みを残さない）
      const rollback = [...done, write].reverse();
      let rollbackFailed = false;
      for (const item of rollback) {
        try {
          const now = storage.getItem(item.key);
          if (now !== item.previous) restoreRaw(storage, item.key, item.previous);
        } catch {
          rollbackFailed = true;
        }
      }
      return { ok: false, reason: rollbackFailed ? "rollbackFailed" : "writeFailed" };
    }
  }
  return { ok: true };
}

// ---- 確認画面用：現在のデータの概要 ----

export type CurrentSummary = {
  habit: { kind: "none" } | { kind: "broken" } | { kind: "ok"; name: string };
  notes: { kind: "none" } | { kind: "broken" } | { kind: "ok"; count: number };
};

export function summarizeCurrent(raws: StoredRaws): CurrentSummary {
  let habit: CurrentSummary["habit"] = { kind: "none" };
  if (raws.habit !== null) {
    const parsed = parseRestartData(raws.habit);
    habit = parsed.ok ? { kind: "ok", name: parsed.data.habit.name } : { kind: "broken" };
  }
  let notes: CurrentSummary["notes"] = { kind: "none" };
  if (raws.notes !== null) {
    const parsed = parseNotesData(raws.notes);
    notes = parsed.ok ? { kind: "ok", count: parsed.data.notes.length } : { kind: "broken" };
  }
  return { habit, notes };
}
