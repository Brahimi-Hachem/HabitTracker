// Renders light markdown as Preact elements. Text goes in as text nodes, so nothing is parsed as HTML.
import { parseMarkdown, type Block, type Inline } from '../../domain/markdown';

function Runs({ c }: { c: Inline[] }) {
  return (
    <>
      {c.map((r, i) => (r.t === 'b' ? <strong key={i}>{r.v}</strong> : r.t === 'i' ? <em key={i}>{r.v}</em> : r.v))}
    </>
  );
}

function BlockView({ b }: { b: Block }) {
  if (b.k === 'h') {
    const Tag = b.level === 1 ? 'h2' : b.level === 2 ? 'h3' : 'h4';
    return <Tag class="md-h"><Runs c={b.c} /></Tag>;
  }
  if (b.k === 'p') return <p class="md-p"><Runs c={b.c} /></p>;
  return (
    <ul class="md-ul">
      {b.items.map((it, i) => (
        <li key={i} class={it.check === null ? '' : 'md-check'}>
          {it.check !== null && (
            <span class="md-box" aria-label={it.check ? 'Done' : 'Not done'} role="img">{it.check ? '☑' : '☐'}</span>
          )}
          <Runs c={it.c} />
        </li>
      ))}
    </ul>
  );
}

export function Markdown({ src }: { src: string }) {
  const blocks = parseMarkdown(src);
  if (!blocks.length) return <p class="muted">Nothing to preview yet.</p>;
  return (
    <div class="md">
      {blocks.map((b, i) => (
        <BlockView key={i} b={b} />
      ))}
    </div>
  );
}
