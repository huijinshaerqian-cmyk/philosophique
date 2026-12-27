interface SrNativeUIBridge {
  setSuppressSelectionMenu?: (suppress: boolean) => void;
  isSuppressSelectionMenu?: () => boolean;
}

declare global {
  interface Window {
    SrNativeUI?: SrNativeUIBridge;
  }
}

let installed = false;
let lastSent: boolean | null = null;

function isEditableElement(node: EventTarget | Node | null): boolean {
  if (!node) return false;
  const el =
    node instanceof Element
      ? node
      : node instanceof Node
        ? node.parentElement
        : null;
  if (!el) return false;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return true;
  }
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
}

function isReaderTextSurface(node: EventTarget | Node | null): boolean {
  if (!node) return false;
  const el =
    node instanceof Element
      ? node
      : node instanceof Node
        ? node.parentElement
        : null;
  if (!el) return false;
  return Boolean(el.closest('.pdf-text-layer, [data-pdf-page], [data-reflow-reader]'));
}

function setNativeSuppress(suppress: boolean): void {
  if (lastSent === suppress) return;
  lastSent = suppress;
  try {
    window.SrNativeUI?.setSuppressSelectionMenu?.(suppress);
  } catch {
    // Web / desktop environments do not expose SrNativeUI
  }
}

/**
 * Suppresses Android WebView's floating text-selection ActionMode toolbar
 * (Copy / Share / Translate / System settings) on PDF & reflowable reader text
 * while keeping native editing menus working inside inputs and textareas.
 */
export function installNativeSelectionGuard(): void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return;
  installed = true;

  const syncFromSelectionOrFocus = () => {
    if (isEditableElement(document.activeElement)) {
      setNativeSuppress(false);
      return;
    }
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const node = sel.anchorNode ?? sel.focusNode;
      setNativeSuppress(isReaderTextSurface(node) && !isEditableElement(node));
      return;
    }
    // Keep last surface intent when selection is temporarily collapsed during touch/pen press
  };

  document.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      const target = e.target;
      if (isEditableElement(target)) {
        setNativeSuppress(false);
      } else if (isReaderTextSurface(target)) {
        setNativeSuppress(true);
      } else {
        setNativeSuppress(false);
      }
    },
    true
  );

  document.addEventListener(
    'focusin',
    (e: FocusEvent) => {
      if (isEditableElement(e.target)) {
        setNativeSuppress(false);
      }
    },
    true
  );

  document.addEventListener(
    'focusout',
    () => {
      window.setTimeout(syncFromSelectionOrFocus, 0);
    },
    true
  );

  document.addEventListener('selectionchange', syncFromSelectionOrFocus, true);

  document.addEventListener(
    'contextmenu',
    (e: MouseEvent) => {
      const target = e.target;
      if (isEditableElement(target)) return;
      if (isReaderTextSurface(target)) {
        // Prevent native browser/WebView context menu popup; do NOT stopPropagation
        // so custom recall-hint right-click listeners still fire normally.
        e.preventDefault();
      }
    },
    true
  );
}
