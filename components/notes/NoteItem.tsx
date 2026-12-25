import { NoteForm, secondaryButton } from "@/components/notes/NoteForm";
import type { NotesState } from "@/hooks/useNotes";
import { formatDisplayDate, isValidDayKey } from "@/lib/dates";
import { isBlank, noteTexts } from "@/lib/notes";
import {
  deleteConfirmMessage,
  NOTE_FIELD_LABELS,
  NOTE_TYPE_LABELS,
  NOTE_UNRESOLVED,
} from "@/lib/notes-messages";
import type { Note } from "@/types/notes";

type Ready = Extract<NotesState, { phase: "ready" }>;

const wrap = "whitespace-pre-wrap [overflow-wrap:anywhere]";

function NoteBody({ note }: { note: Note }) {
  return (
    <dl className="mt-3 grid gap-3">
      {noteTexts(note).map(([field, value]) => {
        const unresolved = note.type === "error" && field === "fix" && isBlank(value);
        if (isBlank(value) && !unresolved) return null;
        const done = note.type === "dev" && field === "remaining" && note.remainingDone;
        return (
          <div key={field} className="min-w-0">
            <dt className="text-sm text-muted">
              {NOTE_FIELD_LABELS[field]}
              {done ? "（✓ 完了）" : ""}
            </dt>
            <dd className={`${wrap} ${field === "errorText" ? "font-mono text-sm" : ""}`}>
              {unresolved ? NOTE_UNRESOLVED : value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function NoteItem({ note, state }: { note: Note; state: Ready }) {
  const edit = state.edit?.id === note.id ? state.edit : null;
  const confirming = state.deletingId === note.id;
  const headingId = `note-${note.id}`;

  return (
    <li className="min-w-0">
      <article aria-labelledby={headingId} className="rounded-2xl bg-card p-4">
        <p className="text-sm text-muted">
          <span className="mr-2 inline-block rounded-md border border-muted px-2">{NOTE_TYPE_LABELS[note.type]}</span>
          {isValidDayKey(note.date) ? formatDisplayDate(note.date) : note.date}
        </p>
        <h4 id={headingId} className={`mt-1 text-lg font-bold ${wrap}`}>
          {note.title}
        </h4>

        {edit ? (
          <div className="mt-3">
            <NoteForm
              mode="edit"
              draft={edit.draft}
              date={edit.draft.date ?? ""}
              today={state.today}
              errors={edit.errors}
              similar={edit.similar}
              onTitle={edit.setTitle}
              onDate={edit.setDate}
              onText={edit.setText}
              onRemainingDone={edit.setRemainingDone}
              onSubmit={edit.save}
              onCancel={edit.cancel}
            />
          </div>
        ) : (
          <>
            <NoteBody note={note} />
            {confirming ? (
              <div role="group" aria-label="削除の確認" className="mt-4 rounded-xl border border-danger p-3">
                <p className={`text-sm ${wrap}`}>{deleteConfirmMessage(note.title)}</p>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={state.confirmDelete}
                    className="min-h-12 rounded-xl border border-danger px-4 font-bold text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    削除する
                  </button>
                  <button type="button" onClick={state.cancelDelete} className={secondaryButton}>
                    キャンセル
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-3">
                <button type="button" onClick={() => state.startEdit(note.id)} className={secondaryButton}>
                  編集
                </button>
                <button type="button" onClick={() => state.requestDelete(note.id)} className={secondaryButton}>
                  削除
                </button>
              </div>
            )}
          </>
        )}
      </article>
    </li>
  );
}
