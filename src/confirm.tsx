import { useEffect, useRef, useSyncExternalStore } from 'react';
import { t } from './i18n';

// A single in-app confirmation surface. window.confirm() blocks the renderer
// (live output and state updates stall) and cannot be styled, localized or
// audited, so every destructive prompt goes through this queue instead.
interface ConfirmRequest {
  id: number;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  resolve: (confirmed: boolean) => void;
}

const queue: ConfirmRequest[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
let current: ConfirmRequest | null = null;

function emit() {
  current = queue[0] ?? null;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function getSnapshot() { return current; }

export interface ConfirmOptions {
  /** Optional heading displayed at the top of the dialog. */
  title?: string;
  /** Label of the confirming button. */
  confirmLabel?: string;
  cancelLabel?: string;
  /** Style the confirming button as destructive. */
  danger?: boolean;
}

/** Resolves true only when the user activates the confirming button. */
export function confirmAction(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    queue.push({
      id: nextId++,
      title: options.title || (options.danger ? t('Confirm destructive action') : t('Confirm action')),
      message,
      confirmLabel: options.confirmLabel || t('Continue'),
      cancelLabel: options.cancelLabel || t('Cancel'),
      danger: options.danger === true,
      resolve,
    });
    emit();
  });
}

function settle(confirmed: boolean) {
  const request = queue.shift();
  if (!request) return;
  request.resolve(confirmed);
  emit();
}

/** Mount once per window. Renders the head of the queue and nothing else. */
export function ConfirmHost() {
  const request = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const dialog = useRef<HTMLDialogElement | null>(null);
  const cancelButton = useRef<HTMLButtonElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const requestId = request?.id;
  useEffect(() => {
    if (requestId === undefined) return;
    if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    // Safe default: focus lands on Cancel, so Enter dismisses instead of
    // confirming a destructive action.
    cancelButton.current?.focus();
    return () => {
      if (node?.open) node.close();
      const previous = returnFocus.current;
      returnFocus.current = null;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [requestId]);

  // Never leave a caller waiting if the host goes away.
  useEffect(() => () => {
    for (const pending of queue.splice(0)) pending.resolve(false);
    emit();
  }, []);

  if (!request) return null;
  return <dialog
    className="confirm-dialog"
    ref={dialog}
    role={request.danger ? 'alertdialog' : undefined}
    aria-labelledby="confirm-dialog-title"
    aria-describedby="confirm-dialog-message"
    onCancel={event => { event.preventDefault(); settle(false); }}
    onClick={event => { if (event.target === dialog.current) settle(false); }}
  >
    <h2 className="confirm-dialog-title" id="confirm-dialog-title">{request.title}</h2>
    <p id="confirm-dialog-message">{request.message}</p>
    <div className="confirm-actions">
      <button type="button" className="outline-button" ref={cancelButton} onClick={() => settle(false)}>{request.cancelLabel}</button>
      <button type="button" className={`button ${request.danger ? 'danger-button' : 'primary-button'}`} onClick={() => settle(true)}>{request.confirmLabel}</button>
    </div>
  </dialog>;
}
