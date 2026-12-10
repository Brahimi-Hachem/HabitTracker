import { useEffect, useState } from 'preact/hooks';

interface ToastAction {
  label: string;
  run: () => unknown;
}

interface ToastItem {
  id: number;
  message: string;
  action?: ToastAction;
}

let current: ToastItem | null = null;
let seq = 0;
let timer: number | undefined;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function showToast(message: string, action?: ToastAction, ms = 5000): void {
  current = { id: ++seq, message, action };
  emit();
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    current = null;
    emit();
  }, ms);
}

function dismiss(): void {
  window.clearTimeout(timer);
  current = null;
  emit();
}

export function Toast() {
  const [item, setItem] = useState<ToastItem | null>(current);
  useEffect(() => {
    const f = () => setItem(current);
    subs.add(f);
    f();
    return () => {
      subs.delete(f);
    };
  }, []);
  if (!item) return null;
  return (
    <div class="toast" role="status" aria-live="polite">
      <span>{item.message}</span>
      {item.action && (
        <button
          type="button"
          class="toast-action"
          onClick={async () => {
            dismiss();
            await item.action!.run();
          }}
        >
          {item.action.label}
        </button>
      )}
    </div>
  );
}
