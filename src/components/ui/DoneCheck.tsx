import { Spinner } from './Feedback';

interface DoneCheckProps {
  /** The work is over: the spinner becomes a check mark that draws itself. */
  done: boolean;
  /** Accessible text of the finished state. */
  label?: string;
}

/** State of a long job the listener waited for (export, download, stem separation). */
export function DoneCheck({ done, label }: DoneCheckProps) {
  if (!done) return <Spinner />;
  return (
    <svg
      viewBox="-0.75 -0.75 24 24"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="size-5 shrink-0 fill-none stroke-accent-green stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
    >
      <circle cx="12" cy="12" r="9" pathLength={1} strokeDasharray={1} className="motion-safe:animate-draw" />
      <path d="M8 12.5l2.7 2.7L16 9.5" pathLength={1} strokeDasharray={1} className="motion-safe:animate-draw motion-safe:[animation-delay:150ms]" />
    </svg>
  );
}
