import { NOTE_TEXT_MAX, NOTE_TITLE_MAX, type NoteField, type NoteFieldError } from "@/lib/notes";
import type { NotesLoadErrorReason } from "@/lib/notes-storage";
import type { NoteTextField, NoteType } from "@/types/notes";

/** ノート機能の固定文 */
export const NOTE_TYPE_LABELS: Record<NoteType, string> = {
  error: "エラー",
  dev: "開発",
  learn: "学習",
};

export const NOTE_FIELD_LABELS: Record<NoteTextField, string> = {
  errorText: "エラー文",
  cause: "原因",
  fix: "直し方",
  done: "やった事",
  decided: "決めた事",
  remaining: "残った事",
  body: "学んだ事",
};

export const NOTE_UNRESOLVED = "未解決";
export const NOTE_REMAINING_DONE_LABEL = "残った事は完了した";

export const NOTES_HEADING = "開発ノート";
export const NOTES_INTRO = "エラー・開発・学習の記録をためて、あとで探せます。";
export const NOTES_BACK_LINK = "← 習慣の記録へ戻る";

export const NOTE_SECRET_WARNING = "APIキー・パスワード・個人情報は書かないでください。";

export const NOTES_STORAGE_NOTE =
  "ノートはこのブラウザの中（localStorage）にだけ保存されます。記録は端末・ブラウザごとに別々で、自動では引き継がれません。移すときは下のバックアップを使ってください。暗号化はされないため、共有の端末では使わないでください。";

export const NOTES_EMPTY = "まだノートがありません。最初の記録を残しましょう。";
export const NOTES_NO_MATCH = "条件に合うノートはありません。検索する言葉や種類を変えてみてください。";

export function notesCountText(shown: number, total: number): string {
  return shown === total ? `${total}件` : `${total}件中 ${shown}件を表示`;
}

export function noteFieldErrorMessage(field: NoteField, error: NoteFieldError): string {
  if (field === "title") {
    return error === "tooLong" ? `タイトルは${NOTE_TITLE_MAX}文字以内で入力してください。` : "タイトルを入力してください。";
  }
  if (field === "date") {
    return error === "futureDate"
      ? "未来の日付は選べません。今日以前の日付を選んでください。"
      : "日付を正しく入力してください。";
  }
  const label = NOTE_FIELD_LABELS[field];
  return error === "tooLong"
    ? `${label}は${NOTE_TEXT_MAX.toLocaleString("ja-JP")}文字以内で入力してください。`
    : `${label}を入力してください。`;
}

export const NOTES_NOTICE_MESSAGES = {
  saved: "保存しました。",
  updated: "更新しました。",
  deleted: "削除しました。",
  invalid: "入力内容を確認してください。",
  saveFailed: "ノートを保存できませんでした。入力内容とこれまでの記録はそのまま残しています。もう一度お試しください。",
  conflict: "別のタブでノートが変更されました。最新の内容を表示しています。もう一度操作してください。",
  reloaded: "もう一度読み込みました。",
} as const;

export type NotesNoticeKind = keyof typeof NOTES_NOTICE_MESSAGES;

export function deleteConfirmMessage(title: string): string {
  return `「${title}」を削除しますか？削除すると元に戻せません。`;
}

export const NOTES_LOAD_ERROR_MESSAGES: Record<NotesLoadErrorReason, string> = {
  readFailed: "ノートの保存データを読み込めませんでした。",
  invalidJson: "ノートの保存データが壊れているため、読み込めませんでした。",
  invalidShape: "ノートの保存データの内容が正しくないため、読み込めませんでした。",
  unsupportedVersion: "このアプリでは読み込めない形式のノートの保存データです。",
};

export const NOTES_LOAD_ERROR_GUIDANCE =
  "ノートの保存データは消去していません。習慣の記録は、トップページでそのまま使えます。ブラウザの設定を確認してから、もう一度読み込んでください。";

export function notesRetryStillFailingMessage(attempts: number): string {
  return `もう一度読み込みましたが、まだ読み込めませんでした（${attempts}回目）。`;
}

export const SIMILAR_ERRORS_HEADING = "似たエラーの過去の記録";
export const SIMILAR_ERRORS_CAUTION = "文字の並びが似ている記録です。同じエラーとは限りません。";

export function similarScoreText(score: number): string {
  return `似ている度合い ${Math.round(score * 100)}%`;
}

// ---- 再開カード（トップページ） ----
export const RESUME_HEADING = "前回の続きから";
export const RESUME_COMPLETE_BUTTON = "完了";
export const RESUME_FULL_TEXT_LINK = "ノートで全文を見る";
export const NOTES_OPEN_LINK = "開発ノートを開く →";
export const RESUME_NOTES_ERROR = "ノートを読み込めなかったため、再開カードを表示できません。ノートの画面で確認してください。";

export function elapsedDaysText(days: number): string {
  return days === 0 ? "今日の記録" : `${days}日前の記録`;
}

export function resumePendingText(count: number): string {
  return count > 1 ? `未完了の残った事：あと${count - 1}件` : "未完了の残った事：これが最後です";
}

export const RESUME_NOTICE_MESSAGES = {
  completedNext: "完了にしました。次の残った事を表示しています。",
  completedLast: "完了にしました。未完了の残った事はもうありません。",
  saveFailed: "完了にできませんでした。記録はそのまま残しています。もう一度お試しください。",
  conflict: "別のタブでノートが変更されました。最新の内容を表示しています。もう一度操作してください。",
} as const;

export type ResumeNoticeKind = keyof typeof RESUME_NOTICE_MESSAGES;

// ---- バックアップ（N-08）と消失対策の案内（N-09） ----
export const BACKUP_HEADING = "バックアップ（書き出し・読み込み）";
export const BACKUP_INTRO =
  "習慣とノートを1つのファイル（JSON）に書き出し、別の端末やブラウザで読み込んで復元できます。";
export const BACKUP_UNENCRYPTED =
  "書き出したファイルは暗号化されません。記録の内容をそのまま読める状態で保存されるため、ファイルの置き場所と共有先に注意してください。";
export const BACKUP_EXPORT_BUTTON = "書き出す（JSONファイル）";
export const BACKUP_IMPORT_LABEL = "バックアップを読み込む（JSONファイルを選ぶ）";
export const BACKUP_SAFARI_NOTE =
  "Safari（iPhone・iPad・Mac）では、このサイトをしばらく開かないと、記録が消える場合があります。定期的に書き出しておくと安心です。";
export const BACKUP_HOME_SCREEN_NOTE =
  "ホーム画面に追加したアプリと Safari では、記録が引き継がれない場合があります。ホーム画面に追加するときは、次の順に進めてください。";
export const BACKUP_HOME_SCREEN_STEPS = [
  "Safari でこの画面を開き、「書き出す」でファイルを保存する",
  "ホーム画面に追加する",
  "追加したアプリでこの画面を開き、保存したファイルを読み込む",
] as const;

export function backupExportedMessage(fileName: string): string {
  return `「${fileName}」の書き出しを始めました。保存先を確認してください。`;
}
export const BACKUP_EXCLUDED_MESSAGES = {
  habit: { none: "習慣は未登録のため含めていません。", broken: "習慣の保存データが壊れているため含めていません。" },
  notes: { none: "ノートはまだないため含めていません。", broken: "ノートの保存データが壊れているため含めていません。" },
} as const;
export const BACKUP_EXPORT_ERRORS = {
  nothing: "書き出すデータがありません。",
  readFailed: "保存データを読み込めなかったため、書き出せませんでした。",
  downloadFailed: "ファイルを書き出せませんでした。もう一度お試しください。",
} as const;

const UNCHANGED = "現在のデータは変更していません。";
export const BACKUP_IMPORT_ERRORS = {
  tooLarge: `ファイルが大きすぎるため読み込めません（10MBまで）。${UNCHANGED}`,
  invalidJson: `ファイルが壊れているか、JSON ではないため読み込めません。${UNCHANGED}`,
  notBackup: `RE:START のバックアップファイルではないため読み込めません。${UNCHANGED}`,
  unsupportedVersion: `このアプリでは読み込めない版のバックアップファイルです。${UNCHANGED}`,
  invalidHabit: `ファイル内の習慣のデータが正しくないため読み込めません。${UNCHANGED}`,
  invalidNotes: `ファイル内のノートのデータが正しくないため読み込めません。${UNCHANGED}`,
  empty: `ファイルに復元できるデータがありません。${UNCHANGED}`,
  fileReadFailed: `ファイルを読み込めませんでした。${UNCHANGED}`,
  readFailed: `保存データを読み込めなかったため、復元できませんでした。${UNCHANGED}`,
} as const;

export const BACKUP_CONFIRM_HEADING = "このバックアップで置き換えますか？";
export const BACKUP_CONFIRM_REPLACE =
  "読み込むと、現在のデータはファイルの内容に置き換わります（結合はしません）。置き換えたあとで元に戻すことはできません。";
export const BACKUP_CONFIRM_EXPORT_FIRST =
  "現在のデータを残したい場合は、先に「今のデータを書き出す」で書き出しておいてください。";
export const BACKUP_CONFIRM_EXPORT_BUTTON = "今のデータを書き出す";
export const BACKUP_CONFIRM_RESTORE_BUTTON = "置き換える";
export const BACKUP_NOT_INCLUDED = "含まれていません（現在のデータをそのまま残します）";

export const BACKUP_RESTORE_MESSAGES = {
  restored: "バックアップから復元しました。",
  conflict: `確認しているあいだに、別のタブで記録が変更されました。復元は中止しました。${UNCHANGED}もう一度ファイルを選んでください。`,
  writeFailed: `保存できなかったため、復元を中止しました。${UNCHANGED}`,
  rollbackFailed:
    "保存の途中で失敗し、元に戻すこともできませんでした。現在のデータが一部だけ置き換わっている可能性があります。もう一度読み込むか、書き出したファイルから復元してください。",
} as const;
