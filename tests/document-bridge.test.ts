import {
  findElementInActiveDocuments,
  getActiveDocuments,
  registerFloatDocument,
  subscribeWindowKeyDown,
} from '../src/frontend/windows/documentBridge';

type Listener = (event: Event) => void;

class FakeDocument {
  readonly listeners = new Map<string, Set<Listener>>();
  readonly element: Element | null;

  constructor(element: Element | null = null) {
    this.element = element;
  }

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.listeners.get(type) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  querySelector(selector: string): Element | null {
    return selector === '#tag-editor input' ? this.element : null;
  }

  dispatchKeyDown(key: string): void {
    for (const listener of Array.from(this.listeners.get('keydown') ?? [])) {
      listener({ key } as KeyboardEvent);
    }
  }
}

describe('documentBridge', () => {
  it('forwards keydown events from registered float documents and detaches them', () => {
    const fakeDocument = new FakeDocument();
    const doc = fakeDocument as unknown as Document;
    const received: string[] = [];
    const unsubscribe = subscribeWindowKeyDown((event) => received.push(event.key));
    const unregister = registerFloatDocument(doc);

    fakeDocument.dispatchKeyDown('3');
    expect(received).toEqual(['3']);
    expect(getActiveDocuments()).toContain(doc);

    unregister();
    fakeDocument.dispatchKeyDown('3');
    expect(received).toEqual(['3']);
    expect(getActiveDocuments()).not.toContain(doc);

    unsubscribe();
  });

  it('finds elements across active float documents', () => {
    const fakeDocument = new FakeDocument({} as Element);
    const doc = fakeDocument as unknown as Document;
    const unregister = registerFloatDocument(doc);

    expect(findElementInActiveDocuments('#tag-editor input')).toBe(fakeDocument.element);
    unregister();
    expect(findElementInActiveDocuments('#tag-editor input')).toBeNull();
  });
});
