// Utilities for importing all supported documents from a folder
// Supports:
// 1. Electron native OS directory picker + fast local server copy (zero browser upload overhead)
// 2. Standard browser / tablet <input webkitdirectory> folder picker
// 3. Drag-and-drop entire folders via DataTransferItem.webkitGetAsEntry()

export const ACCEPTED_DOC_EXT_RE = /\.(pdf|epub|docx|md|markdown|txt|html|htm)$/i;
export const ACCEPTED_PDF_EXT_RE = /\.pdf$/i;
export const ACCEPTED_DOC_INPUT =
  '.pdf,.epub,.docx,.md,.markdown,.txt,.html,.htm,application/pdf,application/epub+zip';

export interface StudyReaderElectronApi {
  pickDirectory?: () => Promise<string | null>;
}

declare global {
  interface Window {
    __STUDYREADER_ELECTRON__?: boolean;
    __STUDYREADER_ELECTRON_API__?: StudyReaderElectronApi;
  }
}

/** Props spread onto <input type="file" /> to enable folder selection in Chromium/WebKit/Android. */
export const FOLDER_INPUT_ATTRS = {
  webkitdirectory: '',
  directory: '',
  mozdirectory: '',
} as Record<string, string>;

export function isSupportedDocFile(file: File, pdfOnly = false): boolean {
  const name = file.name || '';
  // Skip hidden files, macOS metadata, and Office temporary lock files
  if (!name || name.startsWith('.') || name.startsWith('~$')) return false;
  if (pdfOnly) {
    return file.type === 'application/pdf' || ACCEPTED_PDF_EXT_RE.test(name);
  }
  return file.type === 'application/pdf' || ACCEPTED_DOC_EXT_RE.test(name);
}

function fileSortKey(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return rel && rel.length > 0 ? rel : file.name;
}

export function sortFilesNaturally(files: File[]): File[] {
  return [...files].sort((a, b) =>
    fileSortKey(a).localeCompare(fileSortKey(b), 'zh-CN', { numeric: true, sensitivity: 'base' })
  );
}

export function filterSupportedFolderFiles(files: File[], pdfOnly = false): File[] {
  return sortFilesNaturally(files.filter((f) => isSupportedDocFile(f, pdfOnly)));
}

/** Extracts top-level folder name from File.webkitRelativePath when available. */
export function getFolderNameFromFiles(files: File[]): string | null {
  for (const f of files) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (rel && rel.includes('/')) {
      const top = rel.split('/')[0]?.trim();
      if (top) return top;
    }
  }
  return null;
}

/** Uses Electron native folder dialog when running inside the desktop app. */
export async function pickNativeDirectory(): Promise<{ supported: boolean; dirPath: string | null }> {
  const fn = typeof window !== 'undefined' ? window.__STUDYREADER_ELECTRON_API__?.pickDirectory : undefined;
  if (typeof fn !== 'function') {
    return { supported: false, dirPath: null };
  }
  try {
    const dirPath = await fn();
    return { supported: true, dirPath: dirPath || null };
  } catch {
    return { supported: false, dirPath: null };
  }
}

interface WebkitEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (cb: (file: File) => void, errCb?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: WebkitEntryLike[]) => void, errCb?: (err: unknown) => void) => void;
  };
}

function readAllDirectoryEntries(entry: WebkitEntryLike): Promise<WebkitEntryLike[]> {
  return new Promise((resolve) => {
    if (!entry.createReader) {
      resolve([]);
      return;
    }
    const reader = entry.createReader();
    const collected: WebkitEntryLike[] = [];
    const readNext = () => {
      reader.readEntries(
        (batch) => {
          if (!batch || batch.length === 0) {
            resolve(collected);
          } else {
            collected.push(...batch);
            readNext();
          }
        },
        () => resolve(collected)
      );
    };
    readNext();
  });
}

async function traverseEntry(entry: WebkitEntryLike, depth = 0): Promise<File[]> {
  if (depth > 8) return [];
  if (entry.name.startsWith('.') || entry.name.startsWith('~$')) return [];
  if (entry.isFile && entry.file) {
    return new Promise((resolve) => {
      entry.file!(
        (f) => resolve([f]),
        () => resolve([])
      );
    });
  }
  if (entry.isDirectory) {
    const children = await readAllDirectoryEntries(entry);
    const results: File[] = [];
    for (const child of children) {
      const sub = await traverseEntry(child, depth + 1);
      results.push(...sub);
    }
    return results;
  }
  return [];
}

/**
 * Extracts all dropped files, recursively expanding any dropped folders.
 * Falls back cleanly to DataTransfer.files when webkitGetAsEntry is unavailable.
 */
export async function extractDroppedFiles(dataTransfer: DataTransfer): Promise<{
  files: File[];
  folderName: string | null;
}> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: WebkitEntryLike[] = [];
  for (const item of items) {
    const getter = (item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntryLike | null })
      .webkitGetAsEntry;
    if (typeof getter === 'function') {
      const entry = getter.call(item);
      if (entry) entries.push(entry);
    }
  }

  if (entries.length > 0) {
    const hasDir = entries.some((e) => e.isDirectory);
    const folderName = hasDir && entries.length === 1 && entries[0].isDirectory ? entries[0].name : null;
    const all: File[] = [];
    for (const entry of entries) {
      const sub = await traverseEntry(entry, 0);
      all.push(...sub);
    }
    return { files: sortFilesNaturally(all), folderName };
  }

  return {
    files: sortFilesNaturally(Array.from(dataTransfer.files ?? [])),
    folderName: null,
  };
}
