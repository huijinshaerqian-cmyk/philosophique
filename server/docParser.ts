import AdmZip from 'adm-zip';
import fs from 'fs';
import mammoth from 'mammoth';
import { marked } from 'marked';
import path from 'path';
import type { DocFormat, ParsedDocChapter, ParsedDocContent } from '../shared/types';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function sanitizeHtml(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

function guessMime(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

function decodeTextBuffer(buf: Buffer): string {
  // Prefer UTF-8 unless replacement chars indicate GBK/GB18030 Chinese encoding
  const utf8 = buf.toString('utf8');
  const badCount = (utf8.match(/\uFFFD/g) || []).length;
  if (badCount > 3) {
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch {
      return utf8;
    }
  }
  return utf8.replace(/^\uFEFF/, '');
}

function splitHtmlByHeadings(html: string, fallbackTitle: string): ParsedDocChapter[] {
  const clean = sanitizeHtml(html).trim();
  if (!clean) {
    return [{ index: 1, title: fallbackTitle, html: '<p>（文档内容为空）</p>' }];
  }

  // Split at <h1> or <h2> boundaries when there are multiple sections
  const parts = clean.split(/(?=<h[12]\b[^>]*>)/i).filter((p) => stripTags(p).length > 0);
  if (parts.length <= 1) {
    return [{ index: 1, title: fallbackTitle, html: clean }];
  }

  const chapters: ParsedDocChapter[] = [];
  parts.forEach((chunk, idx) => {
    const m = /<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/i.exec(chunk);
    const title = m ? stripTags(m[1]).slice(0, 60) : idx === 0 ? '引言 / 开头' : `第 ${idx + 1} 节`;
    chapters.push({
      index: chapters.length + 1,
      title: title || `第 ${idx + 1} 节`,
      html: chunk.trim(),
    });
  });

  return chapters.length > 0 ? chapters : [{ index: 1, title: fallbackTitle, html: clean }];
}

// ---------------------------------------------------------------------------
// EPUB Parser (Chapters + TOC + Inline Images + Cover Image Extraction)
// ---------------------------------------------------------------------------

function parseXmlAttr(tag: string, attr: string): string {
  const re = new RegExp(`${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(tag);
  return (m?.[1] ?? m?.[2] ?? '').trim();
}

function resolveZipPath(baseDir: string, relPath: string): string {
  const cleanRel = decodeURIComponent(relPath.split('#')[0].split('?')[0]);
  const joined = path.posix.normalize(path.posix.join(baseDir, cleanRel));
  return joined.replace(/^\/+/, '');
}

export function extractEpubCover(filePath: string, targetCoverPath: string): boolean {
  try {
    const zip = new AdmZip(filePath);
    const containerEntry = zip.getEntry('META-INF/container.xml');
    if (!containerEntry) return false;
    const containerXml = containerEntry.getData().toString('utf8');
    const opfMatch = /full-path\s*=\s*["']([^"']+)["']/i.exec(containerXml);
    if (!opfMatch) return false;

    const opfPath = opfMatch[1];
    const opfDir = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);
    const opfEntry = zip.getEntry(opfPath);
    if (!opfEntry) return false;
    const opfXml = opfEntry.getData().toString('utf8');

    const manifest = new Map<string, { href: string; mediaType: string; props: string }>();
    const itemRe = /<item\b[^>]*>/gi;
    let m: RegExpExecArray | null;
    while ((m = itemRe.exec(opfXml)) !== null) {
      const tag = m[0];
      const id = parseXmlAttr(tag, 'id');
      const href = parseXmlAttr(tag, 'href');
      const mediaType = parseXmlAttr(tag, 'media-type');
      const props = parseXmlAttr(tag, 'properties');
      if (id && href) manifest.set(id, { href, mediaType, props });
    }

    let coverHref: string | null = null;
    // 1. EPUB 3 cover-image property
    for (const item of manifest.values()) {
      if (item.props.includes('cover-image') && item.mediaType.startsWith('image/')) {
        coverHref = item.href;
        break;
      }
    }
    // 2. EPUB 2 <meta name="cover" content="id" />
    if (!coverHref) {
      const metaMatch = /<meta\b[^>]*name\s*=\s*["']cover["'][^>]*>/i.exec(opfXml);
      if (metaMatch) {
        const coverId = parseXmlAttr(metaMatch[0], 'content');
        const found = manifest.get(coverId);
        if (found && found.mediaType.startsWith('image/')) coverHref = found.href;
      }
    }
    // 3. Heuristic: image entry whose id or href mentions "cover"
    if (!coverHref) {
      for (const [id, item] of manifest.entries()) {
        if (item.mediaType.startsWith('image/') && /cover/i.test(`${id} ${item.href}`)) {
          coverHref = item.href;
          break;
        }
      }
    }

    if (!coverHref) return false;
    const zipEntryPath = resolveZipPath(opfDir, coverHref);
    const imgEntry = zip.getEntry(zipEntryPath);
    if (!imgEntry) return false;

    fs.mkdirSync(path.dirname(targetCoverPath), { recursive: true });
    fs.writeFileSync(targetCoverPath, imgEntry.getData());
    return true;
  } catch {
    return false;
  }
}

function parseEpub(filePath: string, fallbackTitle: string): ParsedDocContent {
  const zip = new AdmZip(filePath);
  const containerEntry = zip.getEntry('META-INF/container.xml');
  if (!containerEntry) {
    throw new Error('EPUB 结构损坏：缺少 META-INF/container.xml');
  }
  const containerXml = containerEntry.getData().toString('utf8');
  const opfMatch = /full-path\s*=\s*["']([^"']+)["']/i.exec(containerXml);
  if (!opfMatch) {
    throw new Error('EPUB 结构损坏：无法定位 OPF 清单');
  }

  const opfPath = opfMatch[1];
  const opfDir = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);
  const opfEntry = zip.getEntry(opfPath);
  if (!opfEntry) throw new Error('无法读取 OPF 文件');
  const opfXml = opfEntry.getData().toString('utf8');

  const titleMatch = /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opfXml);
  const authorMatch = /<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opfXml);
  const bookTitle = titleMatch ? stripTags(titleMatch[1]) || fallbackTitle : fallbackTitle;
  const author = authorMatch ? stripTags(authorMatch[1]) : undefined;

  const manifest = new Map<string, { href: string; mediaType: string; props: string }>();
  const itemRe = /<item\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(opfXml)) !== null) {
    const tag = m[0];
    const id = parseXmlAttr(tag, 'id');
    const href = parseXmlAttr(tag, 'href');
    const mediaType = parseXmlAttr(tag, 'media-type');
    const props = parseXmlAttr(tag, 'properties');
    if (id && href) manifest.set(id, { href, mediaType, props });
  }

  // Parse TOC titles from NCX or EPUB3 nav
  const tocTitleByHref = new Map<string, string>();
  for (const item of manifest.values()) {
    if (item.mediaType === 'application/x-dtbncx+xml' || item.href.toLowerCase().endsWith('.ncx')) {
      const ncxEntry = zip.getEntry(resolveZipPath(opfDir, item.href));
      if (ncxEntry) {
        const ncx = ncxEntry.getData().toString('utf8');
        const navRe = /<navPoint[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content[^>]*src\s*=\s*["']([^"']+)["']/gi;
        let nm: RegExpExecArray | null;
        while ((nm = navRe.exec(ncx)) !== null) {
          const label = stripTags(nm[1]);
          const fullSrc = resolveZipPath(path.posix.dirname(resolveZipPath(opfDir, item.href)), nm[2]);
          if (label && !tocTitleByHref.has(fullSrc)) tocTitleByHref.set(fullSrc, label);
        }
      }
    } else if (item.props.includes('nav')) {
      const navPath = resolveZipPath(opfDir, item.href);
      const navEntry = zip.getEntry(navPath);
      if (navEntry) {
        const navHtml = navEntry.getData().toString('utf8');
        const aRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        let am: RegExpExecArray | null;
        while ((am = aRe.exec(navHtml)) !== null) {
          const label = stripTags(am[2]);
          const navDir = path.posix.dirname(navPath) === '.' ? '' : path.posix.dirname(navPath);
          const fullSrc = resolveZipPath(navDir, am[1]);
          if (label && !tocTitleByHref.has(fullSrc)) tocTitleByHref.set(fullSrc, label);
        }
      }
    }
  }

  // Spine order
  const spineIds: string[] = [];
  const itemrefRe = /<itemref\b[^>]*>/gi;
  while ((m = itemrefRe.exec(opfXml)) !== null) {
    const idref = parseXmlAttr(m[0], 'idref');
    if (idref) spineIds.push(idref);
  }

  const chapters: ParsedDocChapter[] = [];
  for (const idref of spineIds) {
    const item = manifest.get(idref);
    if (!item) continue;
    const entryPath = resolveZipPath(opfDir, item.href);
    const entry = zip.getEntry(entryPath);
    if (!entry) continue;

    const rawXhtml = entry.getData().toString('utf8');
    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(rawXhtml);
    let bodyHtml = sanitizeHtml(bodyMatch ? bodyMatch[1] : rawXhtml);

    // Inline local EPUB images as base64 data URIs
    const chapDir = path.posix.dirname(entryPath) === '.' ? '' : path.posix.dirname(entryPath);
    bodyHtml = bodyHtml.replace(
      /(<img\b[^>]*\bsrc\s*=\s*["'])([^"']+)(["'])/gi,
      (_full, prefix: string, src: string, suffix: string) => {
        if (/^(data:|https?:)/i.test(src)) return `${prefix}${src}${suffix}`;
        const imgZipPath = resolveZipPath(chapDir, src);
        const imgEntry = zip.getEntry(imgZipPath);
        if (!imgEntry) return `${prefix}${src}${suffix}`;
        const mime = guessMime(imgZipPath);
        const b64 = imgEntry.getData().toString('base64');
        return `${prefix}data:${mime};base64,${b64}${suffix}`;
      }
    );

    // Also handle SVG <image xlink:href="..."> cover pages
    bodyHtml = bodyHtml.replace(
      /(<image\b[^>]*\b(?:xlink:)?href\s*=\s*["'])([^"']+)(["'])/gi,
      (_full, prefix: string, src: string, suffix: string) => {
        if (/^(data:|https?:)/i.test(src)) return `${prefix}${src}${suffix}`;
        const imgZipPath = resolveZipPath(chapDir, src);
        const imgEntry = zip.getEntry(imgZipPath);
        if (!imgEntry) return `${prefix}${src}${suffix}`;
        const mime = guessMime(imgZipPath);
        const b64 = imgEntry.getData().toString('base64');
        return `${prefix}data:${mime};base64,${b64}${suffix}`;
      }
    );

    if (stripTags(bodyHtml).length === 0 && !/<(img|svg|image)\b/i.test(bodyHtml)) continue;

    const hMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(bodyHtml);
    const chapTitle =
      tocTitleByHref.get(entryPath) ||
      (hMatch ? stripTags(hMatch[1]).slice(0, 60) : '') ||
      `第 ${chapters.length + 1} 章`;

    chapters.push({
      index: chapters.length + 1,
      title: chapTitle,
      html: bodyHtml.trim(),
    });
  }

  return {
    format: 'epub',
    title: bookTitle,
    author,
    chapters:
      chapters.length > 0
        ? chapters
        : [{ index: 1, title: bookTitle, html: '<p>（未解析出可读章节）</p>' }],
  };
}

// ---------------------------------------------------------------------------
// Plain Text (.txt) Smart Chapter Splitter
// ---------------------------------------------------------------------------

function parseTxt(filePath: string, fallbackTitle: string): ParsedDocContent {
  const raw = decodeTextBuffer(fs.readFileSync(filePath)).replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const headingRe =
    /^\s*(第[一二三四五六七八九十百千万零两0-9]+[章节回部卷篇节][\s：:.\-—]*.*|Chapter\s+\d+.*|PART\s+[IVX0-9]+.*)$/i;

  const sections: Array<{ title: string; lines: string[] }> = [];
  let cur: { title: string; lines: string[] } = { title: '开头', lines: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0 && trimmed.length <= 48 && headingRe.test(trimmed)) {
      if (cur.lines.some((l) => l.trim().length > 0)) sections.push(cur);
      cur = { title: trimmed, lines: [] };
    } else {
      cur.lines.push(line);
    }
  }
  if (cur.lines.some((l) => l.trim().length > 0) || sections.length === 0) {
    sections.push(cur);
  }

  // If no headings found and text is very long, split cleanly into readable ~6000-char sections
  let finalSections = sections;
  if (sections.length === 1 && raw.length > 10000) {
    finalSections = [];
    const paras = raw.split(/\n{2,}/).filter((p) => p.trim().length > 0);
    let buf: string[] = [];
    let len = 0;
    for (const p of paras) {
      buf.push(p);
      len += p.length;
      if (len >= 6000) {
        finalSections.push({ title: `第 ${finalSections.length + 1} 节`, lines: buf });
        buf = [];
        len = 0;
      }
    }
    if (buf.length > 0) {
      finalSections.push({ title: `第 ${finalSections.length + 1} 节`, lines: buf });
    }
  }

  const chapters: ParsedDocChapter[] = finalSections.map((sec, idx) => {
    const htmlParas = sec.lines
      .join('\n')
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${escapeHtml(p)}</p>`)
      .join('\n');
    const headingHtml =
      finalSections.length > 1 ? `<h2>${escapeHtml(sec.title)}</h2>\n` : '';
    return {
      index: idx + 1,
      title: finalSections.length === 1 ? fallbackTitle : sec.title,
      html: `${headingHtml}${htmlParas || '<p>（空白章节）</p>'}`,
    };
  });

  return { format: 'txt', title: fallbackTitle, chapters };
}

// ---------------------------------------------------------------------------
// Unified Multi-Format Document Entrypoint
// ---------------------------------------------------------------------------

export async function parseDocumentToChapters(
  filePath: string,
  format: DocFormat,
  fallbackTitle: string
): Promise<ParsedDocContent> {
  if (format === 'epub') {
    return parseEpub(filePath, fallbackTitle);
  }

  if (format === 'docx') {
    const res = await mammoth.convertToHtml({ path: filePath });
    return {
      format: 'docx',
      title: fallbackTitle,
      chapters: splitHtmlByHeadings(res.value || '', fallbackTitle),
    };
  }

  if (format === 'md') {
    const raw = decodeTextBuffer(fs.readFileSync(filePath));
    const rendered = await marked.parse(raw, { gfm: true, breaks: true });
    return {
      format: 'md',
      title: fallbackTitle,
      chapters: splitHtmlByHeadings(rendered, fallbackTitle),
    };
  }

  if (format === 'html') {
    const raw = decodeTextBuffer(fs.readFileSync(filePath));
    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(raw);
    return {
      format: 'html',
      title: fallbackTitle,
      chapters: splitHtmlByHeadings(bodyMatch ? bodyMatch[1] : raw, fallbackTitle),
    };
  }

  if (format === 'txt') {
    return parseTxt(filePath, fallbackTitle);
  }

  throw new Error(`暂不支持在线解析此格式：${format}`);
}
