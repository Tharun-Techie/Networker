import { AlertTriangle, Inbox } from "lucide-react";

/** Shared loading / error / empty states. Use instead of ad-hoc messages. */
export function LoadingState({ text = "Loading…" }: { text?: string }) {
  return (
    <p className="empty" role="status">
      <span className="spinner" aria-hidden="true" /> {text}
    </p>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="err" role="alert">
      <AlertTriangle size={13} style={{ verticalAlign: -2 }} /> {message}
      {onRetry && (
        <span>
          {" "}
          <button type="button" className="btn-sm" onClick={onRetry}>
            Retry
          </button>
        </span>
      )}
    </div>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <p className="empty">
      <Inbox size={13} style={{ verticalAlign: -2 }} /> {text}
    </p>
  );
}
