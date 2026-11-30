import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

type DivProps = HTMLAttributes<HTMLDivElement>;
type HeadingProps = HTMLAttributes<HTMLHeadingElement>;
type ParagraphProps = HTMLAttributes<HTMLParagraphElement>;

/** Outer container with border, background, and rounded corners. */
export function Card({ className, ...props }: DivProps) {
  return (
    <div
      className={cn('rounded-lg border border-border bg-card text-card-foreground', className)}
      {...props}
    />
  );
}

/** Top section that holds the title and description. */
export function CardHeader({ className, ...props }: DivProps) {
  return <div className={cn('flex flex-col space-y-1.5 p-5', className)} {...props} />;
}

/** Card heading, rendered as an <h3>. */
export function CardTitle({ className, ...props }: HeadingProps) {
  return (
    <h3
      className={cn('text-base font-semibold leading-none tracking-tight', className)}
      {...props}
    />
  );
}

/** Muted supporting text shown under the title. */
export function CardDescription({ className, ...props }: ParagraphProps) {
  return <p className={cn('text-sm text-muted-foreground', className)} {...props} />;
}

/** Main body area; top padding is removed to sit flush under the header. */
export function CardContent({ className, ...props }: DivProps) {
  return <div className={cn('p-5 pt-0', className)} {...props} />;
}