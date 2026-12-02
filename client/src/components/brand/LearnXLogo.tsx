import { cn } from '@/lib/utils';

export interface LearnXLogoProps {
  className?: string;
  showWordmark?: boolean;
  wordmarkClassName?: string;
  alt?: string;
  decorative?: boolean;
}

export function LearnXLogo({
  className = 'h-7 w-7',
  showWordmark = false,
  wordmarkClassName,
  alt = 'LearnX logo',
  decorative = false,
}: LearnXLogoProps) {
  const image = (
    <img
      src="/learnx-logo.svg"
      alt={decorative ? '' : alt}
      aria-hidden={decorative || undefined}
      draggable={false}
      className={cn('shrink-0 select-none dark:invert', className)}
    />
  );

  if (!showWordmark) return image;

  return (
    <span className="inline-flex items-center gap-2">
      {image}
      <span className={cn('font-semibold tracking-tight', wordmarkClassName)}>LearnX</span>
    </span>
  );
}
