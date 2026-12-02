import { BookOpen, FileText } from 'lucide-react';
import { type SourceCitation } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';

interface SourceCitationSheetProps {
  citation: SourceCitation | null;
  onClose: () => void;
}

export function SourceCitationSheet({ citation, onClose }: SourceCitationSheetProps) {
  return (
    <Sheet open={Boolean(citation)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>
        <SheetHeader>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <BookOpen className="h-3.5 w-3.5" />
            <span>Verified Source Excerpt</span>
            {citation?.sourceIndex ? (
              <Badge variant="accent" className="tabular-nums">
                [{citation.sourceIndex}]
              </Badge>
            ) : null}
          </div>
          <SheetTitle className="flex items-center gap-2 pt-1">
            <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="truncate">{citation?.documentName}</span>
          </SheetTitle>
          <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
            <span>Page {citation?.pageNumber}</span>
            {typeof citation?.chunkIndex === 'number' && (
              <>
                <span>·</span>
                <span>Chunk #{citation.chunkIndex + 1}</span>
              </>
            )}
            {typeof citation?.similarity === 'number' && (
              <>
                <span>·</span>
                <span>{Math.round(citation.similarity * 100)}% match</span>
              </>
            )}
          </div>
        </SheetHeader>

        <div className="mt-5 flex-1 overflow-y-auto pr-1">
          <div className="rounded-lg border border-border bg-background p-4">
            <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground">
              {citation?.excerpt}
            </p>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
