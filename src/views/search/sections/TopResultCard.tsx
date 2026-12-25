import { Disc, Play, User } from '../../../components/ui/icons';
import { Badge, Card, CardOpenButton, IconButton } from '../../../components/ui';
import type { CatalogItem } from '../../../types/integrations';
import { cn } from '../../../utils/cn';
import { catalogKindLabel, type SearchCopy } from '../searchCopy';

interface TopResultCardProps {
  copy: SearchCopy;
  item: CatalogItem;
  onPlay: (item: CatalogItem) => void;
  onOpen: (item: CatalogItem) => void;
}

/** The first, best match of a search, shown large: a click plays a song or opens anything else. */
export function TopResultCard({ copy, item, onPlay, onOpen }: TopResultCardProps) {
  const isArtist = item.kind === 'artist';
  const kindLabel = catalogKindLabel(copy, item.kind);
  // Some sources send the kind as the subtitle; the badge already says it.
  const subline = item.subtitle?.trim().toLowerCase() === kindLabel.toLowerCase() ? null : item.subtitle;

  return (
    <Card interactive padding="md" className="group relative flex h-full min-h-48 flex-col justify-between gap-4">
      <div
        className={cn(
          'relative flex size-28 items-center justify-center overflow-hidden border border-line bg-cover-placeholder text-fg-muted/50 [&>svg]:size-10',
          isArtist ? 'rounded-full' : 'rounded-xl',
        )}
      >
        {item.cover_url ? (
          <img
            src={item.cover_url}
            alt=""
            decoding="async"
            draggable={false}
            className="absolute inset-0 size-full object-cover"
          />
        ) : isArtist ? (
          <User />
        ) : (
          <Disc />
        )}
      </div>
      <Badge size="sm" className="absolute top-5 right-5">
        {kindLabel}
      </Badge>
      <div className="flex min-w-0 items-end gap-3">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-xl leading-tight font-bold text-fg">{item.title}</div>
          {subline && <div className="truncate text-ui text-fg-muted">{subline}</div>}
        </div>
        {!isArtist && (
          <IconButton
            variant="primary"
            size="lg"
            label={`${copy.playNow}: ${item.title}`}
            onClick={() => onPlay(item)}
            className="relative z-2"
          >
            <Play fill="currentColor" />
          </IconButton>
        )}
      </div>
      <CardOpenButton
        label={`${copy.topResultTitle}: ${item.title}`}
        onClick={() => (item.kind === 'track' ? onPlay(item) : onOpen(item))}
      />
    </Card>
  );
}
