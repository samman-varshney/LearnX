import { cn } from '@/lib/utils';

export interface FolioIconProps {
  className?: string;
  alt?: string;
  decorative?: boolean;
}

export function FolioIcon({
  className = 'h-4 w-4',
  alt = 'Folio owl mascot',
  decorative = false,
}: FolioIconProps) {
  return (
    <img
      src="/folio-logo.svg"
      alt={decorative ? '' : alt}
      aria-hidden={decorative || undefined}
      draggable={false}
      className={cn('shrink-0 select-none dark:invert', className)}
    />
  );
}
