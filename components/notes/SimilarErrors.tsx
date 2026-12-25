import { formatDisplayDate, isValidDayKey } from "@/lib/dates";
import { isBlank } from "@/lib/notes";
import { NOTE_UNRESOLVED, SIMILAR_ERRORS_CAUTION, SIMILAR_ERRORS_HEADING, similarScoreText } from "@/lib/notes-messages";
import type { SimilarError } from "@/lib/similar-errors";

const wrap = "whitespace-pre-wrap [overflow-wrap:anywhere]";

/** 似た過去のエラーと直し方。領域は常に置き、中身だけ変える（aria-live で通知するため） */
export function SimilarErrors({ id, similar }: { id: string; similar: SimilarError[] }) {
  return (
    <div id={id} aria-live="polite" className="empty:hidden">
      {similar.length > 0 && (
        <section aria-label={SIMILAR_ERRORS_HEADING} className="mt-3 rounded-xl border border-accent p-3">
          <p className="font-bold">
            {SIMILAR_ERRORS_HEADING}（{similar.length}件）
          </p>
          <p className="text-sm text-muted">{SIMILAR_ERRORS_CAUTION}</p>
          <ul className="mt-2 grid gap-3">
            {similar.map(({ note, score }) => (
              <li key={note.id} className="min-w-0 rounded-lg bg-canvas p-3">
                <p className={`font-bold ${wrap}`}>{note.title}</p>
                <p className="text-sm text-muted">
                  {isValidDayKey(note.date) ? formatDisplayDate(note.date) : note.date}・{similarScoreText(score)}
                </p>
                <p className="mt-1 text-sm text-muted">直し方</p>
                <p className={wrap}>{isBlank(note.fix) ? NOTE_UNRESOLVED : note.fix}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
