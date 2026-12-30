// A small floating dialog on frosted glass (docs/design.md: glass only
// for what floats). Escape, its close button or a click outside closes it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

/**
 * Every dialog has the same parts (docs/design.md, "Dialogs"): a
 * head with the title, an optional lead line under it and a close button,
 * then the body, then the buttons on the right. With `wide`, room for a
 * list, such as a schema check's results; with `size="full"`, most of the
 * window, for two texts side by side. A `held` dialog, whose contents the
 * user worked on, closes only by its buttons, not by Escape or a click
 * outside.
 */
export function Dialog({ title, lead, children, onClose, wide, size, held }: { title: string; lead?: ReactNode; children: ReactNode; onClose: () => void; wide?: boolean; size?: "full"; held?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !held && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, held]);
  // Only as it opens: later it would take the focus from the field being
  // typed in, or from the editor as the dialog closes.
  useEffect(() => box.current?.querySelector<HTMLElement>("input, button.primary, button.danger")?.focus(), []);
  // On the page's body, so that its glass blurs what is behind it.
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !held && onClose()}>
      <div className={size === "full" ? "dialog full" : wide ? "dialog wide" : "dialog"} role="dialog" aria-modal="true" aria-label={title} ref={box}>
        <div className="dialog-head">
          <div className="dialog-title">
            <h2>{title}</h2>
            {lead && <div className="dialog-lead">{lead}</div>}
          </div>
          <button type="button" className="btn ghost icon" aria-label="Close" title={held ? "Close" : "Close (Esc)"} onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A problem with one field, right under it. */
export function FieldError({ children }: { children: ReactNode }) {
  return (
    <span className="field-error" role="status">
      {children}
    </span>
  );
}

/** The buttons at the foot of a dialog: Cancel, then the action. */
function Buttons({
  cancel = "Cancel",
  action,
  kind,
  disabled,
  aside,
  other,
  onClose,
  onAct,
}: {
  cancel?: string;
  action: string;
  kind: "primary" | "danger";
  disabled: boolean;
  /** A short note at the row's left, such as the name a file is saved as. */
  aside?: ReactNode;
  /** A second way on, between Cancel and the action. */
  other?: { label: string; onAct(): void };
  onClose(): void;
  onAct?(): void;
}) {
  return (
    <div className="buttons">
      {aside && <div className="buttons-aside">{aside}</div>}
      <button type="button" className="btn form" onClick={onClose}>
        {cancel}
      </button>
      {other && (
        <button type="button" className="btn form" disabled={disabled} onClick={other.onAct}>
          {other.label}
        </button>
      )}
      <button type={onAct ? "button" : "submit"} className={`btn form ${kind}`} disabled={disabled} onClick={onAct}>
        {action}
      </button>
    </div>
  );
}

/** Asks for one name, such as a new database's. */
export function NameDialog({
  title,
  lead,
  label,
  action,
  prefix,
  initial = "",
  note,
  onSubmit,
  onClose,
}: {
  title: string;
  /** A line under the title on what the name is for. */
  lead?: ReactNode;
  label: string;
  action: string;
  prefix?: string;
  initial?: string;
  /** A line under the field about the name typed so far, if any. */
  note?: (name: string) => ReactNode;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} lead={lead} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(undefined);
          try {
            await onSubmit(name.trim());
            onClose();
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>{label}</span>
          <span className="prefixed">
            {prefix && <span className="mono prefix">{prefix}</span>}
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} required spellCheck={false} autoCapitalize="off" />
          </span>
        </label>
        {note?.(name.trim()) && <div className="dialog-note">{note(name.trim())}</div>}
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <Buttons action={action} kind="primary" disabled={busy || !name.trim()} onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** Asks before something that cannot be undone. */
export function ConfirmDialog({
  title,
  children,
  action,
  cancel = "Cancel",
  danger = true,
  other,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  action: string;
  /** The label of the button that closes without acting. */
  cancel?: string;
  /** A red button, for what cannot be undone. */
  danger?: boolean;
  /** Another way on, such as comparing first; the dialog closes when it is done. */
  other?: { label: string; onAct(): Promise<void> };
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const act = async (does: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await does();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="dialog-form">
        <div className="dialog-text">{children}</div>
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <Buttons
          cancel={cancel}
          action={action}
          kind={danger ? "danger" : "primary"}
          disabled={busy}
          onClose={onClose}
          other={other && { label: other.label, onAct: () => void act(other.onAct) }}
          onAct={() => void act(onConfirm)}
        />
      </div>
    </Dialog>
  );
}

/**
 * A dialog around a form of the caller's fields: submitting runs
 * `onSubmit`, shows its error if it fails, and closes the dialog if not.
 */
export function FormDialog({
  title,
  lead,
  action,
  valid = true,
  danger = false,
  aside,
  children,
  onSubmit,
  onClose,
}: {
  title: string;
  /** A line under the title on what the dialog does. */
  lead?: ReactNode;
  action: string;
  valid?: boolean;
  danger?: boolean;
  /** A short note beside the buttons, at the left of their row. */
  aside?: ReactNode;
  children: ReactNode;
  onSubmit: () => Promise<void>;
  onClose: () => void;
}) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} lead={lead} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(undefined);
          try {
            await onSubmit();
            onClose();
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {children}
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <Buttons action={action} kind={danger ? "danger" : "primary"} disabled={busy || !valid} aside={aside} onClose={onClose} />
      </form>
    </Dialog>
  );
}
