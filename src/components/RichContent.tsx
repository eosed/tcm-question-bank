import React, { useMemo } from 'react';
import katex from 'katex';
import { buildAuthedAssetUrl } from '@/api/client';

type InlinePart =
  | { kind: 'text'; value: string; bold?: boolean }
  | { kind: 'math'; latex: string }
  | { kind: 'image'; alt: string; url: string };

type BlockPart =
  | { kind: 'paragraph'; parts: InlinePart[] }
  | { kind: 'display_math'; latex: string }
  | { kind: 'image'; alt: string; url: string };

function parseInline(line: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const regex =
    /(!\[([^\]]*)\]\((\/api\/assets\/[a-zA-Z0-9_-]+)\))|(\$((?:\\\$|[^$\n])+?)\$)|(\*\*([^*]+?)\*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    if (m.index > last) {
      parts.push({ kind: 'text', value: line.slice(last, m.index) });
    }
    if (m[1]) {
      parts.push({ kind: 'image', alt: m[2] ?? '', url: m[3] ?? '' });
    } else if (m[4]) {
      parts.push({ kind: 'math', latex: (m[5] ?? '').trim() });
    } else if (m[6]) {
      parts.push({ kind: 'text', value: m[7] ?? '', bold: true });
    }
    last = regex.lastIndex;
  }
  if (last < line.length) {
    parts.push({ kind: 'text', value: line.slice(last) });
  }
  return parts;
}

function parseBlocks(text: string): BlockPart[] {
  const blocks: BlockPart[] = [];
  const normalized = (text ?? '').replace(/\r\n/g, '\n');
  const displayRe = /\$\$([\s\S]+?)\$\$/g;
  let cursor = 0;
  let m: RegExpExecArray | null;

  const pushPlain = (seg: string) => {
    for (const rawLine of seg.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const imgMatch = trimmed.match(/^!\[([^\]]*)\]\((\/api\/assets\/[a-zA-Z0-9_-]+)\)$/);
      if (imgMatch) {
        blocks.push({ kind: 'image', alt: imgMatch[1] ?? '', url: imgMatch[2] });
      } else {
        blocks.push({ kind: 'paragraph', parts: parseInline(trimmed) });
      }
    }
  };

  while ((m = displayRe.exec(normalized)) !== null) {
    if (m.index > cursor) pushPlain(normalized.slice(cursor, m.index));
    const latex = (m[1] ?? '').trim();
    if (latex) blocks.push({ kind: 'display_math', latex });
    cursor = displayRe.lastIndex;
  }
  if (cursor < normalized.length) pushPlain(normalized.slice(cursor));
  return blocks;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderKatexSafe(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return `<code>${escapeHtml(latex)}</code>`;
  }
}

export function RichContent({
  content,
  className = '',
  placeholder = '',
}: {
  content: string;
  className?: string;
  placeholder?: string;
}) {
  const blocks = useMemo(() => parseBlocks(content), [content]);

  if (blocks.length === 0) {
    return placeholder ? (
      <span className="text-[#86868b] text-[13px]">{placeholder}</span>
    ) : null;
  }

  return (
    <div className={`rich-content text-[#1d1d1f] break-words ${className}`}>
      {blocks.map((blk, i) => {
        if (blk.kind === 'display_math') {
          return (
            <div
              key={i}
              className="my-2 overflow-x-auto text-center"
              dangerouslySetInnerHTML={{ __html: renderKatexSafe(blk.latex, true) }}
            />
          );
        }
        if (blk.kind === 'image') {
          return (
            <img
              key={i}
              src={buildAuthedAssetUrl(blk.url)}
              alt={blk.alt || '题目插图'}
              loading="lazy"
            />
          );
        }
        return (
          <p key={i}>
            {blk.parts.map((p, j) => {
              if (p.kind === 'text') {
                return p.bold ? <strong key={j}>{p.value}</strong> : <React.Fragment key={j}>{p.value}</React.Fragment>;
              }
              if (p.kind === 'math') {
                return (
                  <span
                    key={j}
                    dangerouslySetInnerHTML={{ __html: renderKatexSafe(p.latex, false) }}
                  />
                );
              }
              return (
                <img
                  key={j}
                  src={buildAuthedAssetUrl(p.url)}
                  alt={p.alt || '插图'}
                  className="inline-block max-h-40 align-middle"
                />
              );
            })}
          </p>
        );
      })}
    </div>
  );
}
