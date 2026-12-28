import type { ReactNode } from 'react';

/**
 * Lightweight zero-dependency Markdown renderer for AI companion replies.
 * Strips noisy raw symbols (###, **, *, `, ---) and renders calm, readable
 * book-style typography for Chinese philosophy study notes and quizzes.
 */
function renderInline(raw: string, isDark: boolean): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Match **bold**, `code`, or *italic*
  const re = /(\*\*([^*\n]+?)\*\*|`([^`\n]+?)`|\*([^*\n]+?)\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let k = 0;
  while ((match = re.exec(raw)) !== null) {
    if (match.index > last) {
      nodes.push(raw.slice(last, match.index));
    }
    if (match[2] !== undefined) {
      nodes.push(
        <strong key={k++} className={isDark ? 'font-semibold text-white' : 'font-semibold text-[#111116]'}>
          {match[2]}
        </strong>
      );
    } else if (match[3] !== undefined) {
      nodes.push(
        <code
          key={k++}
          className={`rounded px-1 py-[1px] font-mono text-[0.9em] ${
            isDark ? 'bg-white/[0.08] text-[#d5ccff]' : 'bg-black/[0.055] text-[#4b3fc7]'
          }`}
        >
          {match[3]}
        </code>
      );
    } else if (match[4] !== undefined) {
      nodes.push(
        <em key={k++} className="italic opacity-90">
          {match[4]}
        </em>
      );
    }
    last = match.index + match[0].length;
  }
  if (last < raw.length) {
    nodes.push(raw.slice(last));
  }
  return nodes;
}

export default function CleanMarkdownText({
  text,
  isDark,
}: {
  text: string;
  isDark: boolean;
}) {
  // Normalize accidental multiple asterisks / decorative rules
  const lines = (text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let key = 0;
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code / diagram block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence
      blocks.push(
        <pre
          key={key++}
          className={`my-2 overflow-x-auto rounded-[9px] px-3 py-2 font-mono text-[11.5px] leading-relaxed ${
            isDark ? 'bg-white/[0.05] text-[#dcdce4]' : 'bg-[#f4f4f8] text-[#2b2b34]'
          }`}
        >
          {codeLines.join('\n')}
        </pre>
      );
      continue;
    }

    // Horizontal rule
    if (/^([-*_]){3,}$/.test(trimmed)) {
      blocks.push(
        <div
          key={key++}
          className={`my-2.5 h-px ${isDark ? 'bg-white/[0.08]' : 'bg-black/[0.07]'}`}
        />
      );
      i += 1;
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const level = trimmed.indexOf(' ');
      const title = headingMatch[1].replace(/\*\*/g, '').trim();
      blocks.push(
        <div
          key={key++}
          className={`${level <= 2 ? 'mt-3 text-[13.5px] font-semibold' : 'mt-2.5 text-[12.8px] font-semibold'} mb-1 leading-snug ${
            isDark ? 'text-white' : 'text-[#16161c]'
          }`}
        >
          {renderInline(title, isDark)}
        </div>
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={key++}
          className={`my-2 border-l-2 pl-3 text-[12.5px] leading-relaxed ${
            isDark ? 'border-[#6d5dfc]/60 text-[#c9c9d3]' : 'border-[#6d5dfc]/45 text-[#4a4a55]'
          }`}
        >
          {renderInline(quoteLines.join(' '), isDark)}
        </blockquote>
      );
      continue;
    }

    // Unordered list (- / * / •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={key++} className="my-1.5 space-y-1 pl-4">
          {items.map((item, idx) => (
            <li key={idx} className="list-disc marker:opacity-50 leading-[1.68]">
              {renderInline(item, isDark)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (1. / 2.)
    if (/^\d+[.、）)]\s*/.test(trimmed)) {
      const items: Array<{ num: string; body: string }> = [];
      while (i < lines.length && /^\d+[.、）)]\s*/.test(lines[i].trim())) {
        const m = lines[i].trim().match(/^(\d+)[.、）)]\s*(.*)$/);
        if (m) items.push({ num: m[1], body: m[2] });
        i += 1;
      }
      blocks.push(
        <div key={key++} className="my-1.5 space-y-2">
          {items.map((item, idx) => (
            <div key={idx} className="flex items-start gap-2 leading-[1.68]">
              <span
                className={`mt-[2px] flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold tabular-nums ${
                  isDark ? 'bg-[#6d5dfc]/22 text-[#c8c0ff]' : 'bg-[#6d5dfc]/12 text-[#5243de]'
                }`}
              >
                {item.num}
              </span>
              <div className="min-w-0 flex-1">{renderInline(item.body, isDark)}</div>
            </div>
          ))}
        </div>
      );
      continue;
    }

    // Regular paragraph
    blocks.push(
      <p key={key++} className="my-1.5 leading-[1.72]">
        {renderInline(trimmed, isDark)}
      </p>
    );
    i += 1;
  }

  return <div className="text-[13px] [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">{blocks}</div>;
}
