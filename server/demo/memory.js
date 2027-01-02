// Local demo & tests only. The Netlify function always uses the site store.
export function memoryStore() {
  const entries = new Map();
  return {
    async get(k) {
      return structuredClone(entries.get(k)?.data);
    },
    async getWithMetadata(k) {
      return structuredClone(entries.get(k));
    },
    async setJSON(k, data, opts = {}) {
      const existing = entries.get(k);
      if ((opts.onlyIfNew && existing) || (opts.onlyIfMatch && opts.onlyIfMatch !== existing?.etag))
        return { modified: false };
      entries.set(k, { data: structuredClone(data), etag: crypto.randomUUID() });
      return { modified: true };
    },
  };
}
