"use client";

import { primaryButton, secondaryButton } from "@/components/notes/NoteForm";
import { useBackup, type BackupNotice } from "@/hooks/useBackup";
import type { CurrentSummary } from "@/lib/backup";
import {
  BACKUP_CONFIRM_EXPORT_BUTTON,
  BACKUP_CONFIRM_EXPORT_FIRST,
  BACKUP_CONFIRM_HEADING,
  BACKUP_CONFIRM_REPLACE,
  BACKUP_CONFIRM_RESTORE_BUTTON,
  BACKUP_EXCLUDED_MESSAGES,
  BACKUP_EXPORT_BUTTON,
  BACKUP_EXPORT_ERRORS,
  BACKUP_HEADING,
  BACKUP_HOME_SCREEN_NOTE,
  BACKUP_HOME_SCREEN_STEPS,
  BACKUP_IMPORT_ERRORS,
  BACKUP_IMPORT_LABEL,
  BACKUP_INTRO,
  BACKUP_NOT_INCLUDED,
  BACKUP_RESTORE_MESSAGES,
  BACKUP_SAFARI_NOTE,
  BACKUP_UNENCRYPTED,
  backupExportedMessage,
} from "@/lib/notes-messages";

const wrap = "whitespace-pre-wrap [overflow-wrap:anywhere]";

function noticeText(notice: BackupNotice): { text: string; error: boolean } {
  switch (notice.kind) {
    case "exported": {
      const extra = [
        notice.excluded.habit ? BACKUP_EXCLUDED_MESSAGES.habit[notice.excluded.habit] : "",
        notice.excluded.notes ? BACKUP_EXCLUDED_MESSAGES.notes[notice.excluded.notes] : "",
      ].join("");
      return { text: backupExportedMessage(notice.fileName) + extra, error: false };
    }
    case "exportError":
      return { text: BACKUP_EXPORT_ERRORS[notice.reason], error: true };
    case "importError":
      return { text: BACKUP_IMPORT_ERRORS[notice.reason], error: true };
    case "restore":
      return { text: BACKUP_RESTORE_MESSAGES[notice.result], error: notice.result !== "restored" };
  }
}

function currentHabit(current: CurrentSummary["habit"]): string {
  if (current.kind === "ok") return current.name;
  return current.kind === "none" ? "未登録" : "保存データが壊れています";
}

function currentNotes(current: CurrentSummary["notes"]): string {
  if (current.kind === "ok") return `${current.count}件`;
  return current.kind === "none" ? "0件" : "保存データが壊れています";
}

function formatExportedAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("ja-JP");
}

/** /notes のバックアップと案内。ノートや習慣が読み込めない状態でも表示する（復元できるように） */
export function BackupSection() {
  const { notice, confirm, exportBackup, chooseFile, confirmRestore, cancelRestore } = useBackup();
  const shown = notice ? noticeText(notice) : null;

  return (
    <section aria-labelledby="backup-heading" className="mt-6 min-w-0 rounded-2xl bg-card p-4">
      <h3 id="backup-heading" className="text-xl font-bold">
        {BACKUP_HEADING}
      </h3>
      <p className="mt-2 text-sm">{BACKUP_INTRO}</p>
      <p className="mt-2 text-sm text-muted">{BACKUP_UNENCRYPTED}</p>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <button type="button" onClick={exportBackup} className={primaryButton}>
          {BACKUP_EXPORT_BUTTON}
        </button>
        <div>
          <label htmlFor="backup-file" className="block font-medium">
            {BACKUP_IMPORT_LABEL}
          </label>
          <input
            id="backup-file"
            type="file"
            accept="application/json,.json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = ""; // 同じファイルをもう一度選べるようにする
              if (file) chooseFile(file);
            }}
            className="mt-1 block min-h-12 w-full rounded-xl border border-muted bg-canvas p-2 text-sm text-ink file:mr-3 file:min-h-10 file:rounded-lg file:border-0 file:bg-missed file:px-3 file:font-bold file:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
        </div>
      </div>

      {confirm && (
        <div role="group" aria-labelledby="backup-confirm-heading" className="mt-4 rounded-xl border border-danger p-3">
          <p id="backup-confirm-heading" className="font-bold">
            {BACKUP_CONFIRM_HEADING}
          </p>
          <p className="mt-2 text-sm font-bold text-danger">{BACKUP_CONFIRM_REPLACE}</p>
          <p className="mt-1 text-sm">{BACKUP_CONFIRM_EXPORT_FIRST}</p>
          <dl className="mt-3 grid gap-2 text-sm">
            <div>
              <dt className="text-muted">ファイル</dt>
              <dd className={wrap}>
                {confirm.fileName}（書き出し：{formatExportedAt(confirm.summary.exportedAt)}）
              </dd>
            </div>
            <div>
              <dt className="text-muted">習慣</dt>
              <dd className={wrap}>
                {confirm.summary.habitName ?? BACKUP_NOT_INCLUDED}
                <span className="block text-muted">現在：{currentHabit(confirm.current.habit)}</span>
              </dd>
            </div>
            <div>
              <dt className="text-muted">ノート</dt>
              <dd className={wrap}>
                {confirm.summary.noteCount === null ? BACKUP_NOT_INCLUDED : `${confirm.summary.noteCount}件`}
                <span className="block text-muted">現在：{currentNotes(confirm.current.notes)}</span>
              </dd>
            </div>
          </dl>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <button type="button" onClick={exportBackup} className={secondaryButton}>
              {BACKUP_CONFIRM_EXPORT_BUTTON}
            </button>
            <button
              type="button"
              onClick={confirmRestore}
              className="min-h-12 rounded-xl border border-danger px-4 font-bold text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {BACKUP_CONFIRM_RESTORE_BUTTON}
            </button>
            <button type="button" onClick={cancelRestore} className={secondaryButton}>
              キャンセル
            </button>
          </div>
        </div>
      )}

      <p aria-live="polite" className="mt-3 text-sm text-ink empty:hidden">
        {shown && !shown.error ? shown.text : ""}
      </p>
      <p role="alert" className="mt-3 rounded-xl border border-danger p-3 text-sm text-danger empty:hidden">
        {shown && shown.error ? shown.text : ""}
      </p>

      <div className="mt-4 rounded-xl border border-muted p-3 text-sm">
        <p>{BACKUP_SAFARI_NOTE}</p>
        <p className="mt-2">{BACKUP_HOME_SCREEN_NOTE}</p>
        <ol className="mt-1 list-decimal pl-6">
          {BACKUP_HOME_SCREEN_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
    </section>
  );
}
