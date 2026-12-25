import { useId } from "react";
import { NOTE_TEXT_FIELDS, NOTE_TEXT_MAX, NOTE_TITLE_MAX, NOTE_TYPES, REQUIRED_TEXT_FIELD, isBlank, type NoteErrors } from "@/lib/notes";
import {
  NOTE_FIELD_LABELS,
  NOTE_REMAINING_DONE_LABEL,
  NOTE_SECRET_WARNING,
  NOTE_TYPE_LABELS,
  noteFieldErrorMessage,
} from "@/lib/notes-messages";
import { countCodePoints } from "@/lib/records";
import type { SimilarError } from "@/lib/similar-errors";
import { SimilarErrors } from "@/components/notes/SimilarErrors";
import type { NoteDraft, NoteTextField, NoteType } from "@/types/notes";
import type { DayKey } from "@/types/restart";

export const inputClass =
  "mt-1 block w-full rounded-xl border border-muted bg-canvas px-3 text-base text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
export const primaryButton =
  "min-h-12 rounded-xl bg-accent px-4 font-bold text-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";
export const secondaryButton =
  "min-h-12 rounded-xl border border-muted bg-missed px-4 font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type Props = {
  mode: "create" | "edit";
  draft: NoteDraft;
  /** 表示する日付（新規は本人が変えるまで今日） */
  date: DayKey | string;
  today: DayKey;
  errors: NoteErrors;
  /** 似た過去のエラー（エラー文の下に自動で表示する） */
  similar?: SimilarError[];
  onType?: (type: NoteType) => void;
  onTitle: (value: string) => void;
  onDate: (value: string) => void;
  onText: (field: NoteTextField, value: string) => void;
  onRemainingDone?: (value: boolean) => void;
  onSubmit: () => void;
  onCancel?: () => void;
};

function FieldError({ id, message }: { id: string; message: string | null }) {
  return (
    <p id={id} role="alert" className="mt-1 text-sm text-danger empty:hidden">
      {message ?? ""}
    </p>
  );
}

function Counter({ id, length, max }: { id: string; length: number; max: number }) {
  return (
    <p id={id} className={`mt-1 text-sm ${length > max ? "text-danger" : "text-muted"}`}>
      {length.toLocaleString("ja-JP")} / {max.toLocaleString("ja-JP")}文字
    </p>
  );
}

/** 登録・編集の共通フォーム。表示だけを担い、検証と保存は呼び出し元（hooks/useNotes）が行う */
export function NoteForm(props: Props) {
  const { mode, draft, date, today, errors, similar, onType, onTitle, onDate, onText, onRemainingDone, onSubmit, onCancel } = props;
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const titleLength = countCodePoints(draft.title.trim());
  const error = (field: Parameters<typeof noteFieldErrorMessage>[0]) => {
    const reason = errors[field];
    return reason ? noteFieldErrorMessage(field, reason) : null;
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {mode === "create" && onType ? (
        <fieldset>
          <legend className="font-medium">種類</legend>
          <div className="mt-1 grid grid-cols-3 gap-2">
            {NOTE_TYPES.map((type) => (
              <label
                key={type}
                className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-muted bg-canvas px-2 has-checked:border-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
              >
                <input
                  type="radio"
                  name={id("type")}
                  value={type}
                  checked={draft.type === type}
                  onChange={() => onType(type)}
                  className="size-5 accent-accent"
                />
                {NOTE_TYPE_LABELS[type]}
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <p className="text-sm text-muted">種類：{NOTE_TYPE_LABELS[draft.type]}（変更できません）</p>
      )}

      <div>
        <label htmlFor={id("title")} className="block font-medium">
          タイトル<span className="text-sm text-muted">（必須）</span>
        </label>
        <input
          id={id("title")}
          type="text"
          value={draft.title}
          onChange={(event) => onTitle(event.target.value)}
          autoComplete="off"
          aria-invalid={errors.title !== undefined}
          aria-describedby={`${id("title-count")} ${id("title-error")}`}
          className={`${inputClass} min-h-12`}
        />
        <Counter id={id("title-count")} length={titleLength} max={NOTE_TITLE_MAX} />
        <FieldError id={id("title-error")} message={error("title")} />
      </div>

      <div>
        <label htmlFor={id("date")} className="block font-medium">
          日付<span className="text-sm text-muted">（必須・今日以前）</span>
        </label>
        <input
          id={id("date")}
          type="date"
          value={date}
          max={today}
          onChange={(event) => onDate(event.target.value)}
          aria-invalid={errors.date !== undefined}
          aria-describedby={id("date-error")}
          className={`${inputClass} min-h-12`}
        />
        <FieldError id={id("date-error")} message={error("date")} />
      </div>

      <p className="rounded-xl border border-muted p-3 text-sm">{NOTE_SECRET_WARNING}</p>

      {NOTE_TEXT_FIELDS[draft.type].map((field) => {
        const required = field === REQUIRED_TEXT_FIELD[draft.type];
        return (
          <div key={field}>
            <label htmlFor={id(field)} className="block font-medium">
              {NOTE_FIELD_LABELS[field]}
              <span className="text-sm text-muted">（{required ? "必須" : "任意"}）</span>
            </label>
            <textarea
              id={id(field)}
              value={draft[field]}
              onChange={(event) => onText(field, event.target.value)}
              rows={field === "errorText" ? 5 : 3}
              spellCheck={field === "errorText" ? false : undefined}
              aria-invalid={errors[field] !== undefined}
              aria-describedby={`${id(`${field}-count`)} ${id(`${field}-error`)}`}
              className={`${inputClass} py-2 ${field === "errorText" ? "font-mono text-sm" : ""}`}
            />
            <Counter id={id(`${field}-count`)} length={countCodePoints(draft[field])} max={NOTE_TEXT_MAX} />
            <FieldError id={id(`${field}-error`)} message={error(field)} />
            {field === "errorText" && similar && <SimilarErrors id={id("similar")} similar={similar} />}
          </div>
        );
      })}

      {mode === "edit" && draft.type === "dev" && onRemainingDone && !isBlank(draft.remaining) && (
        <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-muted px-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent">
          <input
            type="checkbox"
            checked={draft.remainingDone}
            onChange={(event) => onRemainingDone(event.target.checked)}
            className="size-5 accent-accent"
          />
          {NOTE_REMAINING_DONE_LABEL}
        </label>
      )}

      <div className={mode === "edit" ? "grid grid-cols-2 gap-3" : "grid"}>
        <button type="submit" className={primaryButton}>
          {mode === "create" ? "保存する" : "更新する"}
        </button>
        {mode === "edit" && onCancel && (
          <button type="button" onClick={onCancel} className={secondaryButton}>
            キャンセル
          </button>
        )}
      </div>
    </form>
  );
}
