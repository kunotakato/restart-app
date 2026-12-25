"use client";

import { useEffect, useState } from "react";
import {
  backupFileName,
  BACKUP_MAX_BYTES,
  parseBackup,
  planExport,
  readStoredRaws,
  restoreBackup,
  serializeBackup,
  summarizeBackup,
  summarizeCurrent,
  type Backup,
  type BackupStorage,
  type BackupSummary,
  type CurrentSummary,
  type ExcludedReason,
  type StoredRaws,
} from "@/lib/backup";
import { getTodaySnapshot } from "@/lib/clock";
import type { BACKUP_EXPORT_ERRORS, BACKUP_IMPORT_ERRORS, BACKUP_RESTORE_MESSAGES } from "@/lib/notes-messages";
import { notifyNotesChanged } from "@/lib/notes-storage";
import { notifyStorageChanged } from "@/lib/storage";

export type BackupNotice =
  | { kind: "exported"; fileName: string; excluded: { habit: ExcludedReason | null; notes: ExcludedReason | null } }
  | { kind: "exportError"; reason: keyof typeof BACKUP_EXPORT_ERRORS }
  | { kind: "importError"; reason: keyof typeof BACKUP_IMPORT_ERRORS }
  | { kind: "restore"; result: keyof typeof BACKUP_RESTORE_MESSAGES };

export type BackupConfirm = { fileName: string; summary: BackupSummary; current: CurrentSummary };

export type BackupState = {
  notice: BackupNotice | null;
  confirm: BackupConfirm | null;
  exportBackup: () => void;
  chooseFile: (file: File) => void;
  confirmRestore: () => void;
  cancelRestore: () => void;
};

const getStorage = (): BackupStorage => window.localStorage;

/** ファイルとして保存させる（ブラウザの機能だけを使う。外部へは送らない） */
function download(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** バックアップの書き出し・読み込み。検証と書き込みは lib/backup.ts に任せる */
export function useBackup(): BackupState {
  const [notice, setNotice] = useState<BackupNotice | null>(null);
  const [pending, setPending] = useState<{ backup: Backup; expected: StoredRaws; view: BackupConfirm } | null>(null);

  // 画面を移動したら（cacheComponents で状態が残るため）確認表示を閉じる
  useEffect(() => () => setPending(null), []);

  function exportBackup() {
    setNotice(null);
    const plan = planExport(getStorage, new Date().toISOString());
    if (!plan.ok) {
      setNotice({ kind: "exportError", reason: plan.reason });
      return;
    }
    const fileName = backupFileName(getTodaySnapshot());
    try {
      download(serializeBackup(plan.backup), fileName);
      setNotice({ kind: "exported", fileName, excluded: plan.excluded });
    } catch {
      setNotice({ kind: "exportError", reason: "downloadFailed" });
    }
  }

  return {
    notice,
    confirm: pending?.view ?? null,
    exportBackup,
    chooseFile: (file) => {
      setNotice(null);
      setPending(null);
      if (file.size > BACKUP_MAX_BYTES) {
        setNotice({ kind: "importError", reason: "tooLarge" });
        return;
      }
      file.text().then(
        (text) => {
          const parsed = parseBackup(text, file.size);
          if (!parsed.ok) {
            setNotice({ kind: "importError", reason: parsed.reason });
            return;
          }
          // 確認画面を出した時点の保存文字列。置き換える直前に読み直して比べる
          const expected = readStoredRaws(getStorage);
          if (!expected) {
            setNotice({ kind: "importError", reason: "readFailed" });
            return;
          }
          setPending({
            backup: parsed.backup,
            expected,
            view: { fileName: file.name, summary: summarizeBackup(parsed.backup), current: summarizeCurrent(expected) },
          });
        },
        () => setNotice({ kind: "importError", reason: "fileReadFailed" }),
      );
    },
    confirmRestore: () => {
      if (!pending) return;
      const result = restoreBackup(getStorage, pending.backup, pending.expected);
      setPending(null);
      if (result.ok) {
        setNotice({ kind: "restore", result: "restored" });
      } else if (result.reason === "readFailed") {
        setNotice({ kind: "importError", reason: "readFailed" });
        return;
      } else {
        setNotice({ kind: "restore", result: result.reason });
      }
      // 成功・失敗のどちらでも、画面を保存データに合わせ直す（失敗時は元のまま、または一部置き換えの状態）
      notifyStorageChanged();
      notifyNotesChanged();
    },
    cancelRestore: () => setPending(null),
  };
}
