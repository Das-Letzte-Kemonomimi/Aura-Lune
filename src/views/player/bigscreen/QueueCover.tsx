import { CoverImage } from '../../../components/ui';
import { Music } from '../../../components/ui/icons';
import { coverUrlWithSize } from '../../../utils/mediaUrl';

/** Small cover of a queued song. */
export function QueueCover({ cover }: { cover: string | null }) {
  return (
    <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-cover-placeholder">
      <CoverImage
        src={coverUrlWithSize(cover, 256)}
        fallback={<Music size={15} className="text-fg-muted" />}
        loading="lazy"
        decoding="async"
        className="size-full object-cover"
      />
    </div>
  );
}
