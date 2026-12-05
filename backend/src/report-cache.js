export function createReportCache({ maxShops = 512, ttlMs = 20_000 } = {}) {
  const shops = new Map();
  return {
    invalidate(owner) {
      shops.delete(String(owner));
    },
    async get(owner, month, load) {
      const key = String(owner);
      let months = shops.get(key);
      if (months) shops.delete(key);
      else months = new Map();
      shops.set(key, months);
      if (shops.size > maxShops) shops.delete(shops.keys().next().value);

      const cached = months.get(month);
      if (cached && cached.expires > Date.now()) return cached.result;
      const entry = { expires: Infinity, result: Promise.resolve().then(load) };
      months.set(month, entry);
      if (months.size > 12) months.delete(months.keys().next().value);
      try {
        const result = await entry.result;
        entry.expires = Date.now() + ttlMs;
        return result;
      } catch (error) {
        if (months.get(month) === entry) months.delete(month);
        throw error;
      }
    }
  };
}

export const reportCache = createReportCache();
