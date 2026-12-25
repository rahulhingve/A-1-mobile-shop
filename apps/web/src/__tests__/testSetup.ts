// Ensures deterministic Storage & matchMedia across Node 20-26 + jsdom
if (typeof window !== 'undefined') {
  const makeStorage = (): Storage => {
    const store = new Map<string, string>();
    return {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(String(key)) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(String(key));
      },
      setItem: (key: string, value: string) => {
        store.set(String(key), String(value));
      },
    };
  };

  if (!window.localStorage || typeof window.localStorage.clear !== 'function') {
    const ls = makeStorage();
    Object.defineProperty(window, 'localStorage', { value: ls, configurable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
  }
  if (!window.sessionStorage || typeof window.sessionStorage.clear !== 'function') {
    const ss = makeStorage();
    Object.defineProperty(window, 'sessionStorage', { value: ss, configurable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: ss, configurable: true });
  }
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
}
