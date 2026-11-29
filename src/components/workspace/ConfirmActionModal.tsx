import { AlertTriangle, X } from 'lucide-react';

export interface PendingConfirmation {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface ConfirmActionModalProps {
  pending: PendingConfirmation | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmActionModal({
  pending,
  busy,
  onCancel,
  onConfirm,
}: ConfirmActionModalProps) {
  if (!pending) return null;

  return (
    <div className="absolute inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 rounded-[2px] shadow-2xl p-4 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle
              size={17}
              className={pending.destructive ? 'text-red-500 shrink-0' : 'text-amber-500 shrink-0'}
            />
            <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              {pending.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Cancel action"
            className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            <X size={15} />
          </button>
        </div>

        <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
          {pending.description}
        </p>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="h-8 px-3 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-zinc-400 rounded-[2px]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`h-8 px-3.5 text-xs font-semibold rounded-[2px] transition-colors disabled:opacity-60 ${
              pending.destructive
                ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
            }`}
          >
            {busy ? 'Working...' : pending.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
