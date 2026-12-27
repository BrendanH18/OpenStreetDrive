// Display and input preferences are independent of the saved world and its URL.
// Storage may be blocked even when the window exposes it. Resolve it inside each operation.
export function textSetting(key, getStore = () => globalThis.localStorage) {
  return {
    read() {
      try {
        return getStore()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    write(value) {
      try {
        const store = getStore();
        if (!store) return false;
        if (value === null) store.removeItem(key);
        else store.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function preference(name, fallback, storage = undefined, { valid, legacy = false } = {}) {
  const key = `jev-fsd-${legacy ? "" : "ui-"}${name}`;
  const setting = textSetting(key, () => storage ?? globalThis.localStorage);
  const accepts = (value) =>
    typeof value === typeof fallback &&
    (typeof value !== "number" || Number.isFinite(value)) &&
    (valid?.(value) ?? true);

  return {
    read() {
      try {
        const raw = setting.read();
        if (raw == null) return fallback;
        const value = legacy ? raw : JSON.parse(raw);
        return accepts(value) ? value : fallback;
      } catch {
        return fallback;
      }
    },
    write(value) {
      try {
        if ((valid || legacy) && !accepts(value)) return false;
        return setting.write(legacy ? value : JSON.stringify(value));
      } catch {
        return false;
      }
    },
    reset: () => setting.write(null),
  };
}
