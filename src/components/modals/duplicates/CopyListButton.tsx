import { useTimedMessage } from '../../../hooks/useTimedMessage';
import type { Translations } from '../../../i18n';
import { Button } from '../../ui';
import { Check, Copy } from '../../ui/icons';

interface CopyListButtonProps {
  loc: Translations;
  /** Called on the click: a list of thousands of paths is only put together when it is wanted. */
  paths: () => string[];
  onError: (error: unknown) => void;
  disabled?: boolean;
  children: string;
}

/** Copies paths to the clipboard, one per line. */
export function CopyListButton({ loc, paths, onError, disabled, children }: CopyListButtonProps) {
  const [copied, showCopied] = useTimedMessage();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(paths().join('\n'));
      showCopied(loc.common.copied, 2500);
    } catch (e: unknown) {
      onError(e);
    }
  };
  return (
    <>
      <Button disabled={disabled} onClick={() => void copy()}>
        {copied ? <Check /> : <Copy />}
        {children}
      </Button>
      <span role="status" className="sr-only">
        {copied}
      </span>
    </>
  );
}
