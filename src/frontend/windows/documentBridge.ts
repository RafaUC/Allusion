/**
 * Cross-document bridge for floating dock windows.
 *
 * Every float is a `window.open` child with its own `Document` and window
 * object. Native DOM events never bubble from a child document into the main
 * window, so global `window.addEventListener('keydown', ...)` listeners only
 * see events from the main document. This bridge attaches a keydown listener
 * to the main document and every registered float document and forwards the
 * original native events to the shared subscribers.
 *
 * The registered float documents are also the source of truth for code that
 * needs to find DOM in whichever window hosts a panel (for example, focusing
 * the tag editor input when it is floating).
 */

export type WindowKeyDownHandler = (event: KeyboardEvent) => void;

const keyDownHandlers = new Set<WindowKeyDownHandler>();
const floatDocumentRefs = new Map<Document, number>();
let mainDocumentListening = false;

function getMainDocument(): Document | undefined {
  return typeof document === 'undefined' ? undefined : document;
}

function dispatchKeyDown(event: KeyboardEvent): void {
  // Copy to an array so a handler that unsubscribes during dispatch does not
  // affect the current event's remaining listeners.
  for (const handler of Array.from(keyDownHandlers)) {
    handler(event);
  }
}

function syncMainDocumentListener(): void {
  const mainDocument = getMainDocument();
  if (!mainDocument) {
    return;
  }
  if (keyDownHandlers.size > 0 && !mainDocumentListening) {
    mainDocument.addEventListener('keydown', dispatchKeyDown);
    mainDocumentListening = true;
  } else if (keyDownHandlers.size === 0 && mainDocumentListening) {
    mainDocument.removeEventListener('keydown', dispatchKeyDown);
    mainDocumentListening = false;
  }
}

/**
 * Registers a keydown subscriber for events from the main window and all open
 * float windows. Returns a disposer that removes the subscription.
 */
export function subscribeWindowKeyDown(handler: WindowKeyDownHandler): () => void {
  keyDownHandlers.add(handler);
  syncMainDocumentListener();
  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    keyDownHandlers.delete(handler);
    syncMainDocumentListener();
  };
}

/**
 * Adds a float document to the bridge. Returns a disposer that detaches the
 * document's keydown listener and removes it from active document discovery.
 */
export function registerFloatDocument(doc: Document): () => void {
  const mainDocument = getMainDocument();
  const count = floatDocumentRefs.get(doc) ?? 0;
  if (count === 0 && doc !== mainDocument) {
    doc.addEventListener('keydown', dispatchKeyDown);
  }
  floatDocumentRefs.set(doc, count + 1);
  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    const nextCount = (floatDocumentRefs.get(doc) ?? 1) - 1;
    if (nextCount > 0) {
      floatDocumentRefs.set(doc, nextCount);
      return;
    }
    floatDocumentRefs.delete(doc);
    if (doc !== mainDocument) {
      doc.removeEventListener('keydown', dispatchKeyDown);
    }
  };
}

/** Documents that can currently host app panels: main window first, then floats. */
export function getActiveDocuments(): Document[] {
  const documents: Document[] = [];
  const mainDocument = getMainDocument();
  if (mainDocument) {
    documents.push(mainDocument);
  }
  for (const doc of floatDocumentRefs.keys()) {
    if (doc !== mainDocument) {
      documents.push(doc);
    }
  }
  return documents;
}

/** Queries the first matching element across the main window and all floats. */
export function findElementInActiveDocuments<T extends Element = Element>(
  selector: string,
): T | null {
  for (const doc of getActiveDocuments()) {
    const element = doc.querySelector<T>(selector);
    if (element) {
      return element;
    }
  }
  return null;
}
