// Light markdown for notes: headings, bullets, checklists, **bold**, *italic*.
// Output is plain data. The UI renders it with Preact text nodes, so no HTML is ever parsed or injected.

export type Inline = { t: 'text'; v: string } | { t: 'b'; v: string } | { t: 'i'; v: string };

export type Block =
  | { k: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { k: 'p'; c: Inline[] }
  | { k: 'ul'; items: { check: boolean | null; c: Inline[] }[] };

const INLINE_RE = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*)/;

/** Splits one line into text, bold and italic runs. Markers never create tags; `<` stays text. */
export function parseInline(line: string): Inline[] {
  const out: Inline[] = [];
  for (const part of line.split(INLINE_RE)) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) out.push({ t: 'b', v: part.slice(2, -2) });
    else if (part.startsWith('*') && part.endsWith('*') && part.length > 2 && !part.startsWith('* ')) out.push({ t: 'i', v: part.slice(1, -1) });
    else out.push({ t: 'text', v: part });
  }
  return out;
}

/** Block parser. Unknown syntax stays as paragraph text. */
export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  let list: Extract<Block, { k: 'ul' }> | null = null;
  for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const check = /^[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      list = null;
      continue;
    }
    if (check || bullet) {
      if (!list) {
        list = { k: 'ul', items: [] };
        blocks.push(list);
      }
      if (check) list.items.push({ check: check[1].toLowerCase() === 'x', c: parseInline(check[2]) });
      else list.items.push({ check: null, c: parseInline(bullet![1]) });
      continue;
    }
    list = null;
    if (h) blocks.push({ k: 'h', level: h[1].length as 1 | 2 | 3, c: parseInline(h[2]) });
    else blocks.push({ k: 'p', c: parseInline(line) });
  }
  return blocks;
}

/** One-line plain text for list previews (markers removed, no newlines). */
export function plainPreview(src: string, max = 140): string {
  const text = src
    .split('\n')
    .map((l) => l.replace(/^#{1,3}\s+/, '').replace(/^[-*]\s+(\[[ xX]\]\s+)?/, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1'))
    .filter((l) => l.trim())
    .join(' ');
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
