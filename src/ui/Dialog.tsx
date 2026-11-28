import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';

import { errorMessage } from '../lib/errors';
import { Button } from './Button';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => element.getClientRects().length > 0,
  );
}

export interface DialogProps {
  open: boolean;
  /** Called on Escape, the close button, or any other request to close. Set `open` to false in it. */
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Buttons along the bottom. */
  footer?: ReactNode;
  size?: 'small' | 'medium' | 'large';
  /** What to focus on opening. Defaults to the first control in the dialog's content. */
  initialFocus?: RefObject<HTMLElement | null>;
}

/**
 * A modal dialog. While open, the rest of the window cannot be used, Tab
 * stays inside the dialog, and Escape closes it. On closing, focus goes back
 * to the control that was focused when it opened.
 */
export function Dialog({ open, onClose, title, children, footer, size = 'medium', initialFocus }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  // The latest onClose, so the effects below need not re-run when it changes.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const restoreFocus = () => {
      const target = opener.current;
      opener.current = null;
      if (target && target.isConnected) target.focus();
    };
    if (open && !dialog.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      const body = dialog.querySelector<HTMLElement>('.dialog-body');
      const first = initialFocus?.current ?? (body && focusables(body)[0]) ?? focusables(dialog)[0];
      first?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      restoreFocus();
    }
    return () => {
      // Unmounted while open (the parent stopped rendering it, or gave it a
      // new `key`). The element itself is asked, not `ref.current`: React
      // empties the ref when it re-runs effects in development, the dialog is
      // still on screen then, and giving up the opener at that point left
      // focus nowhere when the dialog later closed.
      if (!dialog.isConnected && opener.current) restoreFocus();
    };
  }, [open, initialFocus]);

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
      return;
    }
    if (event.key !== 'Tab' || !ref.current) return;
    const items = focusables(ref.current);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !ref.current.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !ref.current.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <dialog
      ref={ref}
      className={`dialog dialog-${size}`}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        // The browser's own Escape handling; the parent decides.
        event.preventDefault();
        closeRef.current();
      }}
      onClose={() => {
        // Closed by the browser despite the above: keep the parent in step.
        if (open) closeRef.current();
      }}
    >
      {open && (
        <>
          <header className="dialog-header">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="dialog-close" aria-label="Close" onClick={() => closeRef.current()}>
              ×
            </button>
          </header>
          <div className="dialog-body">{children}</div>
          {footer && <footer className="dialog-footer">{footer}</footer>}
        </>
      )}
    </dialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** What will happen, in plain words. */
  children: ReactNode;
  /** The action, e.g. "Delete contact". */
  confirmLabel: string;
  cancelLabel?: string;
  /** Styles the confirm button as dangerous. Use for anything that removes data. */
  destructive?: boolean;
  /** Runs the action. If it throws, the message is shown in the dialog and it stays open. */
  onConfirm: () => void | Promise<void>;
  /** Called on cancel, and after `onConfirm` succeeds. Set `open` to false in it. */
  onClose: () => void;
}

/** Asks "are you sure?" before an action. Focus starts on Cancel. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      setBusy(false);
      onClose();
    } catch (caught) {
      setBusy(false);
      setError(errorMessage(caught));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={title}
      size="small"
      initialFocus={cancel}
      footer={
        <>
          <Button variant={destructive ? 'danger' : 'primary'} busy={busy} onClick={() => void confirm()}>
            {confirmLabel}
          </Button>
          <Button ref={cancel} variant="ghost" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
        </>
      }
    >
      <div className="dialog-message">{children}</div>
      {error !== null && (
        <p className="callout callout-warning" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
