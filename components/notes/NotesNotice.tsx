import type { NotesNotice as Notice } from "@/hooks/useNotes";
import { NOTES_NOTICE_MESSAGES } from "@/lib/notes-messages";

/** 保存結果の通知。領域は常に置き、中身だけ変える（aria-live の確実な通知のため）。target が合うものだけ表示する */
export function NotesNotice({ notice, target }: { notice: Notice | null; target: Notice["target"] }) {
  const mine = notice && notice.target === target ? notice.kind : null;
  const isError = mine === "saveFailed";
  return (
    <>
      <p aria-live="polite" className="mt-3 text-sm text-ink empty:hidden">
        {mine && !isError ? NOTES_NOTICE_MESSAGES[mine] : ""}
      </p>
      <p role="alert" className="mt-3 rounded-xl border border-danger p-3 text-sm text-danger empty:hidden">
        {isError ? NOTES_NOTICE_MESSAGES.saveFailed : ""}
      </p>
    </>
  );
}
