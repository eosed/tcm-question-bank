export type InlineToken =
  | { kind: 'text'; value: string; bold?: boolean }
  | { kind: 'math'; latex: string }
  | { kind: 'image'; alt: string; assetId: string };

export type RichBlock =
  | { kind: 'paragraph'; tokens: InlineToken[] }
  | { kind: 'display_math'; latex: string }
  | { kind: 'image'; alt: string; assetId: string };

const ASSET_RE = /^\/api\/assets\/([a-zA-Z0-9_-]+)$/;

function parseInlineTokens(line: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const regex = /(!\[([^\]]*)\]\((\/api\/assets\/[a-zA-Z0-9_-]+)\))|(\$((?:\\\$|[^$\n])+?)\$)|(\*\*([^*]+?)\*\*)/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = regex.exec(line)) !== null) {
    if (m.index > lastIdx) {
      tokens.push({ kind: 'text', value: line.slice(lastIdx, m.index) });
    }
    if (m[1]) {
      const alt = m[2] ?? '';
      const url = m[3] ?? '';
      const idMatch = url.match(ASSET_RE);
      if (idMatch) {
        tokens.push({ kind: 'image', alt, assetId: idMatch[1] });
      } else {
        tokens.push({ kind: 'text', value: m[1] });
      }
    } else if (m[4]) {
      tokens.push({ kind: 'math', latex: (m[5] ?? '').trim() });
    } else if (m[6]) {
      tokens.push({ kind: 'text', value: m[7] ?? '', bold: true });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < line.length) {
    tokens.push({ kind: 'text', value: line.slice(lastIdx) });
  }
  return tokens;
}

export function parseRichBlocks(rawText: string): RichBlock[] {
  const blocks: RichBlock[] = [];
  const normalized = (rawText ?? '').replace(/\r\n/g, '\n');

  const displayRe = /\$\$([\s\S]+?)\$\$/g;
  let cursor = 0;
  let dm: RegExpExecArray | null;

  const pushPlainSegment = (segment: string) => {
    const lines = segment.split('\n');
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      const standaloneImg = trimmed.match(/^!\[([^\]]*)\]\((\/api\/assets\/[a-zA-Z0-9_-]+)\)$/);
      if (standaloneImg) {
        const idMatch = standaloneImg[2].match(ASSET_RE);
        if (idMatch) {
          blocks.push({ kind: 'image', alt: standaloneImg[1] ?? '', assetId: idMatch[1] });
          continue;
        }
      }

      blocks.push({ kind: 'paragraph', tokens: parseInlineTokens(trimmed) });
    }
  };

  while ((dm = displayRe.exec(normalized)) !== null) {
    if (dm.index > cursor) {
      pushPlainSegment(normalized.slice(cursor, dm.index));
    }
    const latex = (dm[1] ?? '').trim();
    if (latex) {
      blocks.push({ kind: 'display_math', latex });
    }
    cursor = displayRe.lastIndex;
  }

  if (cursor < normalized.length) {
    pushPlainSegment(normalized.slice(cursor));
  }

  return blocks;
}
