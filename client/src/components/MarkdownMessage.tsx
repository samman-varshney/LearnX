import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { type SourceCitation } from '@/lib/api';
import { cn } from '@/lib/utils';

interface MarkdownMessageProps {
  content: string;
  citations?: SourceCitation[];
  onSelectCitation?: (citation: SourceCitation) => void;
  isLoading?: boolean;
  loadingText?: string;
  className?: string;
}

/**
 * Convert \(...\) and \[...\] LaTeX delimiters outside code spans/blocks
 * into $...$ and $$...$$ so remark-math parses all common LLM math formats.
 */
function normalizeMathDelimiters(raw: string): string {
  const segments = raw.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // preserve code blocks & inline code untouched
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner.trim()}$`);
    })
    .join('');
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function hasSkipClass(node: HastNode): boolean {
  const cls = node.properties?.className;
  if (Array.isArray(cls)) {
    return cls.some((c) => typeof c === 'string' && c.includes('katex'));
  }
  if (typeof cls === 'string') {
    return cls.includes('katex');
  }
  return false;
}

/**
 * Rehype plugin that turns prose [n] tokens into interactive citation buttons,
 * skipping <code>, <pre>, and rendered KaTeX math trees.
 */
function createRehypeCitationsPlugin(validIndices: Set<number>) {
  return function rehypeCitations() {
    function walk(node: HastNode, skip: boolean) {
      if (!node.children || node.children.length === 0) return;
      const shouldSkip =
        skip ||
        node.tagName === 'code' ||
        node.tagName === 'pre' ||
        node.tagName === 'math' ||
        node.tagName === 'button' ||
        node.tagName === 'a' ||
        hasSkipClass(node);

      if (shouldSkip) return;

      const nextChildren: HastNode[] = [];
      for (const child of node.children) {
        if (child.type === 'text' && typeof child.value === 'string' && validIndices.size > 0) {
          const text = child.value;
          const regex = /\[(\d+)\]/g;
          let last = 0;
          let match: RegExpExecArray | null;
          let matchedAny = false;

          while ((match = regex.exec(text)) !== null) {
            const citIdx = Number(match[1]);
            if (!validIndices.has(citIdx)) continue;

            matchedAny = true;
            if (match.index > last) {
              nextChildren.push({ type: 'text', value: text.slice(last, match.index) });
            }
            nextChildren.push({
              type: 'element',
              tagName: 'button',
              properties: {
                type: 'button',
                'data-cite-index': citIdx,
              },
              children: [{ type: 'text', value: `[${citIdx}]` }],
            });
            last = regex.lastIndex;
          }

          if (!matchedAny) {
            nextChildren.push(child);
          } else if (last < text.length) {
            nextChildren.push({ type: 'text', value: text.slice(last) });
          }
        } else {
          walk(child, false);
          nextChildren.push(child);
        }
      }
      node.children = nextChildren;
    }

    return (tree: HastNode) => {
      walk(tree, false);
    };
  };
}

export function MarkdownMessage({
  content,
  citations = [],
  onSelectCitation,
  isLoading = false,
  loadingText = 'Preparing response...',
  className,
}: MarkdownMessageProps) {
  const citationMap = useMemo(() => {
    const map = new Map<number, SourceCitation>();
    citations.forEach((c, idx) => {
      map.set(c.sourceIndex ?? idx + 1, c);
    });
    return map;
  }, [citations]);

  const rehypePlugins = useMemo(() => {
    const validIndices = new Set(citationMap.keys());
    return [rehypeKatex, createRehypeCitationsPlugin(validIndices)];
  }, [citationMap]);

  const normalizedContent = useMemo(() => normalizeMathDelimiters(content), [content]);

  if (isLoading) {
    return (
      <div className={cn('text-sm leading-relaxed text-muted-foreground', className)} role="status">
        {loadingText}
      </div>
    );
  }

  return (
    <div className={cn('text-sm leading-relaxed space-y-2.5 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={rehypePlugins}
        components={{
          h1: ({ children }) => (
            <h1 className="text-base font-semibold tracking-tight pt-1">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-sm font-semibold tracking-tight pt-1">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-sm font-medium pt-0.5">{children}</h3>
          ),
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          ul: ({ children }) => (
            <ul className="list-disc pl-5 space-y-1 leading-relaxed">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 space-y-1 leading-relaxed">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-indigo-500/60 pl-3 text-muted-foreground italic space-y-1">
              {children}
            </blockquote>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">{children}</strong>
          ),
          pre: ({ children }) => (
            <pre className="rounded-lg border border-border bg-secondary/70 px-3.5 py-2.5 text-xs font-mono overflow-x-auto leading-relaxed">
              {children}
            </pre>
          ),
          code: ({ className: codeClass, children, ...props }) => {
            const isBlock = Boolean(codeClass && codeClass.includes('language-'));
            if (isBlock) {
              return (
                <code className={cn('font-mono text-xs', codeClass)} {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code
                className="rounded bg-secondary px-1.5 py-0.5 text-[0.82em] font-mono text-foreground"
                {...props}
              >
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-xs border-collapse">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-border bg-secondary/60 px-3 py-2 text-left font-medium">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-border/60 px-3 py-2">{children}</td>
          ),
          button: ({ ...props }) => {
            const rawIdx = (props as Record<string, unknown>)['data-cite-index'];
            const citIdx = Number(rawIdx);
            const cit = Number.isFinite(citIdx) ? citationMap.get(citIdx) : undefined;
            if (!cit) return <button {...props} />;
            return (
              <button
                type="button"
                onClick={() => onSelectCitation?.(cit)}
                aria-label={`Citation ${citIdx}: ${cit.documentName}, page ${cit.pageNumber}`}
                className="inline-flex items-center rounded px-1.5 py-0.5 mx-0.5 text-[11px] font-medium bg-accent text-accent-foreground hover:opacity-80 transition-opacity cursor-pointer align-baseline tabular-nums"
                title={`${cit.documentName} · p. ${cit.pageNumber}`}
              >
                [{citIdx}]
              </button>
            );
          },
        }}
      >
        {normalizedContent}
      </ReactMarkdown>
    </div>
  );
}
