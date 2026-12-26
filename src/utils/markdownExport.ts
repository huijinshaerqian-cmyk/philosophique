import {
  ZOTERO_COLORS,
  findColorPreset,
  type AiOutlineNode,
  type Excerpt,
  type MindmapDraftNode,
  type StudyDoc,
} from '../../shared/types';

function colorMeaning(hex?: string): string {
  if (!hex) return '';
  return findColorPreset(hex).meaning;
}

/**
 * Converts HTML fragments dragged from Gemini / NotebookLM / web pages
 * into clean Obsidian/Typora-friendly Markdown.
 */
export function htmlToMarkdown(html: string, fallbackPlain = ''): string {
  const cleanHtml = (html || '').trim();
  if (!cleanHtml || typeof DOMParser === 'undefined') {
    return (fallbackPlain || '').trim();
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(cleanHtml, 'text/html');

    const walk = (node: Node, listDepth = 0): string => {
      if (node.nodeType === Node.TEXT_NODE) {
        return (node.textContent ?? '').replace(/\u00a0/g, ' ');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';

      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'button') {
        return '';
      }

      const children = () =>
        Array.from(el.childNodes)
          .map((c) => walk(c, listDepth))
          .join('');

      switch (tag) {
        case 'br':
          return '\n';
        case 'h1':
          return `\n# ${children().trim()}\n\n`;
        case 'h2':
          return `\n## ${children().trim()}\n\n`;
        case 'h3':
          return `\n### ${children().trim()}\n\n`;
        case 'h4':
        case 'h5':
        case 'h6':
          return `\n#### ${children().trim()}\n\n`;
        case 'strong':
        case 'b': {
          const inner = children().trim();
          return inner ? `**${inner}**` : '';
        }
        case 'em':
        case 'i': {
          const inner = children().trim();
          return inner ? `*${inner}*` : '';
        }
        case 'code': {
          if (el.parentElement?.tagName.toLowerCase() === 'pre') {
            return el.textContent ?? '';
          }
          const inner = (el.textContent ?? '').trim();
          return inner ? `\`${inner}\`` : '';
        }
        case 'pre': {
          const codeText = (el.textContent ?? '').replace(/\n$/, '');
          return `\n\`\`\`\n${codeText}\n\`\`\`\n\n`;
        }
        case 'blockquote': {
          const lines = children()
            .trim()
            .split('\n')
            .map((l) => `> ${l}`);
          return `\n${lines.join('\n')}\n\n`;
        }
        case 'ul': {
          const items = Array.from(el.children)
            .filter((c) => c.tagName.toLowerCase() === 'li')
            .map((li) => {
              const indent = '  '.repeat(listDepth);
              const content = Array.from(li.childNodes)
                .map((c) => walk(c, listDepth + 1))
                .join('')
                .trim();
              return `${indent}- ${content}`;
            });
          return `\n${items.join('\n')}\n\n`;
        }
        case 'ol': {
          const items = Array.from(el.children)
            .filter((c) => c.tagName.toLowerCase() === 'li')
            .map((li, idx) => {
              const indent = '  '.repeat(listDepth);
              const content = Array.from(li.childNodes)
                .map((c) => walk(c, listDepth + 1))
                .join('')
                .trim();
              return `${indent}${idx + 1}. ${content}`;
            });
          return `\n${items.join('\n')}\n\n`;
        }
        case 'a': {
          const href = el.getAttribute('href') || '';
          const text = children().trim();
          if (href && /^https?:\/\//i.test(href) && text) {
            return `[${text}](${href})`;
          }
          return text;
        }
        case 'p':
        case 'div':
        case 'section':
        case 'article': {
          const inner = children().trim();
          return inner ? `${inner}\n\n` : '';
        }
        default:
          return children();
      }
    };

    const md = walk(doc.body)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return md || fallbackPlain.trim();
  } catch {
    return (fallbackPlain || '').trim();
  }
}

/**
 * Exports an AI Mindmap / Outline tree to clean Markdown (Markmap / XMind / Obsidian compatible).
 */
export function exportOutlineToMarkdown(
  title: string,
  nodes: AiOutlineNode[],
  excerpts: Excerpt[]
): string {
  const excerptById = new Map(excerpts.map((e) => [e.id, e]));
  const lines: string[] = [`# ${title} · 知识导图`, ''];

  const renderNode = (node: AiOutlineNode, depth: number) => {
    const pages = Array.from(
      new Set(
        (node.excerptIds || [])
          .map((id) => excerptById.get(id)?.anchor.page)
          .filter((p): p is number => typeof p === 'number' && p > 0)
      )
    ).sort((a, b) => a - b);
    const pageTag = pages.length > 0 ? ` *(${pages.map((p) => `P.${p}`).join(', ')})*` : '';

    if (depth === 0) {
      lines.push(`## ${node.title}${pageTag}`);
    } else if (depth === 1) {
      lines.push(`### ${node.title}${pageTag}`);
    } else {
      const indent = '  '.repeat(depth - 2);
      lines.push(`${indent}- **${node.title}**${pageTag}`);
    }

    if (node.summary?.trim()) {
      const indent = depth <= 1 ? '' : '  '.repeat(depth - 1);
      lines.push(`${indent}${depth <= 1 ? '' : '- '}${node.summary.trim()}`);
    }

    if (depth <= 1) lines.push('');
    for (const child of node.children || []) {
      renderNode(child, depth + 1);
    }
  };

  for (const n of nodes) renderNode(n, 0);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/**
 * Exports user-built Mindmap tree (from Excerpt hierarchy with parentId / title / isTitleOnly)
 * into clean Markdown compatible with Obsidian, Markmap, and XMind.
 */
export function exportMindmapExcerptsToMarkdown(
  title: string,
  excerpts: Excerpt[]
): string {
  const byId = new Map(excerpts.map((e) => [e.id, e]));
  const childrenMap = new Map<string, Excerpt[]>();
  const roots: Excerpt[] = [];

  const sorted = [...excerpts].sort(
    (a, b) => (a.anchor.page || 0) - (b.anchor.page || 0) || a.createdAt - b.createdAt
  );

  for (const ex of sorted) {
    if (ex.parentId && byId.has(ex.parentId) && ex.parentId !== ex.id) {
      const list = childrenMap.get(ex.parentId) ?? [];
      list.push(ex);
      childrenMap.set(ex.parentId, list);
    } else {
      roots.push(ex);
    }
  }

  const lines: string[] = [`# ${title} · 脑图笔记`, ''];
  const visited = new Set<string>();

  const renderBranch = (ex: Excerpt, depth: number) => {
    if (visited.has(ex.id)) return;
    visited.add(ex.id);

    const pageTag = ` *(P.${ex.anchor.page || 1})*`;
    const headingText = ex.title?.trim() || (ex.isTitleOnly ? ex.text.trim() : '');
    const bodyText = ex.isTitleOnly ? '' : ex.text.trim();

    if (depth === 0) {
      if (headingText) {
        lines.push(`## ${headingText}${pageTag}`);
        if (bodyText) lines.push('', `> ${bodyText.replace(/\n/g, '\n> ')}`);
      } else {
        lines.push(`- ${bodyText || '（图片摘录）'}${pageTag}`);
      }
      if (ex.comment?.trim()) lines.push('', `**批注**：${ex.comment.trim()}`);
      lines.push('');
    } else if (depth === 1) {
      if (headingText) {
        lines.push(`### ${headingText}${pageTag}`);
        if (bodyText) lines.push(`- ${bodyText}`);
      } else {
        lines.push(`- ${bodyText || '（图片摘录）'}${pageTag}`);
      }
      if (ex.comment?.trim()) lines.push(`  - *批注*：${ex.comment.trim()}`);
    } else {
      const indent = '  '.repeat(depth - 1);
      if (headingText) {
        lines.push(`${indent}- **${headingText}**${pageTag}`);
        if (bodyText) lines.push(`${indent}  - ${bodyText}`);
      } else {
        lines.push(`${indent}- ${bodyText || '（图片摘录）'}${pageTag}`);
      }
      if (ex.comment?.trim()) lines.push(`${indent}  - *批注*：${ex.comment.trim()}`);
    }

    const kids = childrenMap.get(ex.id) ?? [];
    for (const child of kids) {
      renderBranch(child, depth + 1);
    }
    if (depth === 1) lines.push('');
  };

  for (const r of roots) renderBranch(r, 0);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/**
 * Extracts a page number hint like [[P.12]], *(P.12)*, [P.12], (P.12), or 第12页
 * and returns cleaned text + parsed 1-based page number.
 */
function extractPageHint(
  raw: string,
  fallbackPage: number
): { cleaned: string; page: number } {
  let page = fallbackPage;
  const patterns = [
    /\s*\[\[\s*P\.?\s*(\d+)\s*\]\]/gi,
    /\s*\*\(\s*P\.?\s*(\d+)\s*\)\*/gi,
    /\s*\[\s*P\.?\s*(\d+)\s*\]/gi,
    /\s*[（(]\s*P\.?\s*(\d+)\s*[）)]/gi,
    /\s*[（(]\s*第\s*(\d+)\s*页\s*[）)]/gi,
  ];
  let cleaned = raw;
  for (const re of patterns) {
    cleaned = cleaned.replace(re, (_m, numStr: string) => {
      const n = Number(numStr);
      if (Number.isFinite(n) && n >= 1) page = Math.floor(n);
      return '';
    });
  }
  return { cleaned: cleaned.trim(), page };
}

/**
 * Parses a structured Markdown note (# headings, indented bullet/numbered lists,
 * blockquotes, paragraphs, and [[P.xx]] page anchors) into a hierarchical Mindmap
 * node tree ready for batch insertion.
 */
export function parseMarkdownToMindmapDrafts(
  markdown: string,
  options: {
    docId: string;
    docTitle: string;
    defaultPage?: number;
  }
): MindmapDraftNode[] {
  const defaultPage = Math.max(1, Math.floor(options.defaultPage || 1));
  const rawLines = (markdown || '').replace(/\r\n/g, '\n').split('\n');

  // Check if there is a single document-level H1 banner followed by H2+ sections
  let h1Count = 0;
  let h2Count = 0;
  for (const l of rawLines) {
    if (/^#\s+/.test(l)) h1Count += 1;
    else if (/^##\s+/.test(l)) h2Count += 1;
  }
  const skipSingleRootH1 = h1Count === 1 && h2Count >= 1;

  const drafts: MindmapDraftNode[] = [];
  // Unified hierarchy stack:
  // heading levels use depth 1..6; list items use depth 10 + indentLevel
  const stack: Array<{ depth: number; tempId: string; color: string }> = [];
  let seq = 0;
  let topBranchIndex = 0;
  let inCodeFence = false;
  let codeBuf: string[] = [];
  let paraBuf: string[] = [];

  const nextColor = () => {
    const c = ZOTERO_COLORS[topBranchIndex % ZOTERO_COLORS.length].hex;
    topBranchIndex += 1;
    return c;
  };

  const currentParent = () => (stack.length > 0 ? stack[stack.length - 1] : null);

  const flushParagraph = () => {
    if (paraBuf.length === 0) return;
    const joined = paraBuf.join('\n').trim();
    paraBuf = [];
    if (!joined) return;

    // Attach "**批注**：..." directly as comment of the previous card
    const noteMatch = /^(?:\*{1,2})?(?:批注|笔记|按语)(?:\*{1,2})?[：:]\s*([\s\S]+)$/.exec(joined);
    if (noteMatch && drafts.length > 0) {
      const prev = drafts[drafts.length - 1];
      prev.comment = prev.comment ? `${prev.comment}\n${noteMatch[1].trim()}` : noteMatch[1].trim();
      return;
    }

    const { cleaned, page } = extractPageHint(joined, defaultPage);
    if (!cleaned) return;
    const parent = currentParent();
    const tempId = `md_${++seq}`;
    const color = parent ? parent.color : nextColor();
    drafts.push({
      tempId,
      parentTempId: parent ? parent.tempId : null,
      anchor: {
        docId: options.docId,
        docTitle: options.docTitle,
        page,
      },
      kind: 'text',
      text: cleaned,
      color,
      tags: ['Markdown'],
    });
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('```')) {
      flushParagraph();
      if (!inCodeFence) {
        inCodeFence = true;
        codeBuf = [];
      } else {
        inCodeFence = false;
        const codeText = codeBuf.join('\n').trim();
        codeBuf = [];
        if (codeText) {
          const parent = currentParent();
          drafts.push({
            tempId: `md_${++seq}`,
            parentTempId: parent ? parent.tempId : null,
            anchor: {
              docId: options.docId,
              docTitle: options.docTitle,
              page: defaultPage,
            },
            kind: 'text',
            text: codeText,
            color: parent ? parent.color : nextColor(),
            tags: ['Markdown'],
          });
        }
      }
      continue;
    }
    if (inCodeFence) {
      codeBuf.push(rawLine);
      continue;
    }

    // Blank line or horizontal rule ends current paragraph
    if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) {
      flushParagraph();
      continue;
    }

    // Markdown Heading (#..######)
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      const level = headingMatch[1].length;
      if (level === 1 && skipSingleRootH1) {
        // Ignore banner title like "# 书名 · 脑图笔记" so H2 branches become top-level cards
        continue;
      }
      const { cleaned, page } = extractPageHint(headingMatch[2].replace(/\s+#+\s*$/, ''), defaultPage);
      if (!cleaned) continue;

      while (stack.length > 0 && stack[stack.length - 1].depth >= level) {
        stack.pop();
      }
      const parent = currentParent();
      const color = parent ? parent.color : nextColor();
      const tempId = `md_${++seq}`;
      drafts.push({
        tempId,
        parentTempId: parent ? parent.tempId : null,
        anchor: {
          docId: options.docId,
          docTitle: options.docTitle,
          page,
        },
        kind: 'text',
        title: cleaned,
        isTitleOnly: true,
        text: cleaned,
        color,
        tags: ['Markdown'],
      });
      stack.push({ depth: level, tempId, color });
      continue;
    }

    // Bullet or numbered list item (supports 2/4-space or tab indentation)
    const listMatch = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.+)$/.exec(rawLine);
    if (listMatch) {
      flushParagraph();
      const indentStr = listMatch[1].replace(/\t/g, '  ');
      const indentLevel = Math.floor(indentStr.length / 2);
      const listDepth = 10 + indentLevel;
      const bodyRaw = listMatch[2].trim();

      // Comment line inside list: "- *批注*：..."
      const listNoteMatch = /^(?:\*{1,2})?(?:批注|笔记|按语)(?:\*{1,2})?[：:]\s*(.+)$/.exec(bodyRaw);
      if (listNoteMatch && drafts.length > 0) {
        const prev = drafts[drafts.length - 1];
        const noteText = listNoteMatch[1].trim();
        prev.comment = prev.comment ? `${prev.comment}\n${noteText}` : noteText;
        continue;
      }

      const { cleaned, page } = extractPageHint(bodyRaw, defaultPage);
      if (!cleaned) continue;

      while (stack.length > 0 && stack[stack.length - 1].depth >= listDepth) {
        stack.pop();
      }
      const parent = currentParent();
      const color = parent ? parent.color : nextColor();
      const tempId = `md_${++seq}`;

      // Pattern 1: "**Title**：Body" or "**Title** - Body" -> card with explicit title + body
      const boldSplit = /^\*\*(.+?)\*\*\s*(?:[：:]|\s+[-—–]\s+)\s*(.+)$/.exec(cleaned);
      // Pattern 2: Pure bold "**Title**" -> bold title node
      const pureBold = !boldSplit ? /^\*\*(.+?)\*\*$/.exec(cleaned) : null;

      if (boldSplit) {
        drafts.push({
          tempId,
          parentTempId: parent ? parent.tempId : null,
          anchor: { docId: options.docId, docTitle: options.docTitle, page },
          kind: 'text',
          title: boldSplit[1].trim(),
          text: boldSplit[2].trim(),
          color,
          tags: ['Markdown'],
        });
      } else if (pureBold) {
        drafts.push({
          tempId,
          parentTempId: parent ? parent.tempId : null,
          anchor: { docId: options.docId, docTitle: options.docTitle, page },
          kind: 'text',
          title: pureBold[1].trim(),
          isTitleOnly: true,
          text: pureBold[1].trim(),
          color,
          tags: ['Markdown'],
        });
      } else {
        drafts.push({
          tempId,
          parentTempId: parent ? parent.tempId : null,
          anchor: { docId: options.docId, docTitle: options.docTitle, page },
          kind: 'text',
          text: cleaned,
          color,
          tags: ['Markdown'],
        });
      }
      stack.push({ depth: listDepth, tempId, color });
      continue;
    }

    // Blockquote "> ..."
    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      const qLine = quoteMatch[1].trim();
      if (qLine) paraBuf.push(qLine);
      continue;
    }

    // Normal text paragraph line
    paraBuf.push(trimmed);
  }

  flushParagraph();
  return drafts;
}

/**
 * Exports highlighted excerpts, dragged Gemini/NotebookLM notes, and optional outline to Markdown.
 */
export function exportNotesToMarkdown(opts: {
  title: string;
  docs?: StudyDoc[];
  excerpts: Excerpt[];
  outlineNodes?: AiOutlineNode[];
}): string {
  const { title, docs = [], excerpts, outlineNodes = [] } = opts;
  const dateStr = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# ${title}`,
    '',
    `> 导出自 StudyReader · ${dateStr} · 共 ${excerpts.length} 条摘录与笔记`,
    '',
  ];

  if (outlineNodes.length > 0) {
    lines.push('---', '', exportOutlineToMarkdown(title, outlineNodes, excerpts).replace(/^# .*\n+/, '## 思维导图与大纲\n\n'));
  }

  // Group excerpts by docId, then sort by page ascending
  const docTitleById = new Map(docs.map((d) => [d.id, d.title || d.filename]));
  const grouped = new Map<string, Excerpt[]>();
  for (const ex of excerpts) {
    const key = ex.anchor.docId || 'unknown';
    const arr = grouped.get(key) ?? [];
    arr.push(ex);
    grouped.set(key, arr);
  }

  lines.push('---', '', '## 标注与笔记', '');

  for (const [docId, items] of grouped.entries()) {
    const docName =
      docTitleById.get(docId) || items[0]?.anchor.docTitle || '未命名文档';
    if (grouped.size > 1) {
      lines.push(`### 《${docName}》`, '');
    }

    const sorted = [...items].sort(
      (a, b) => (a.anchor.page || 0) - (b.anchor.page || 0) || a.createdAt - b.createdAt
    );

    for (const ex of sorted) {
      const meaning = colorMeaning(ex.color);
      const sourceTags = (ex.tags || []).filter(Boolean);
      const badgeParts = [
        `P.${ex.anchor.page || 1}`,
        meaning ? meaning : '',
        ...sourceTags.map((t) => `#${t}`),
      ].filter(Boolean);

      lines.push(`#### ${ex.title?.trim() ? `${ex.title.trim()} · ` : ''}${badgeParts.join(' · ')}`);
      if (!ex.isTitleOnly && ex.text?.trim()) {
        const isExternalAi = sourceTags.some((t) => /gemini|notebooklm/i.test(t));
        if (isExternalAi) {
          lines.push(ex.text.trim());
        } else {
          const quoted = ex.text
            .trim()
            .split('\n')
            .map((l) => `> ${l}`)
            .join('\n');
          lines.push(quoted);
        }
      } else if (ex.cropUrl) {
        lines.push(`> *（扫描截图摘录 · 第 ${ex.anchor.page} 页）*`);
      }

      if (ex.comment?.trim()) {
        lines.push('', `**笔记**：${ex.comment.trim()}`);
      }
      lines.push('');
    }
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export async function copyMarkdownText(content: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(content);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = content;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const safeName = filename.replace(/[\\/:*?"<>|]+/g, '_').replace(/\.pdf$/i, '') || 'study-notes';
  const finalName = safeName.endsWith('.md') ? safeName : `${safeName}.md`;
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = finalName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
