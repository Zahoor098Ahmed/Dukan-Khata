import { normalizePhone, partyType } from './math.js';
import { groups } from './ledger-store.js';

export const maxBackupBytes = 16 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cashTypes = new Set(['sale', 'expense', 'cash_stock']);

export function parseBackup(text) {
  try {
    const { version, ledger } = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (version !== 1) throw new Error();
    const ids = {};
    for (const group of groups) {
      if (!Array.isArray(ledger[group])) throw new Error();
      const keys = ledger[group].map(row => row?.clientId);
      const unique = new Set(keys);
      if (keys.some(key => typeof key !== 'string' || !uuid.test(key)) || unique.size !== keys.length) throw new Error();
      ids[group] = unique;
    }
    for (const row of [...ledger.customers, ...ledger.suppliers]) {
      if (typeof row.name !== 'string' || !row.name.trim() || row.name.length > 80 ||
          (row.phone != null && typeof row.phone !== 'string') ||
          (row.phone?.trim() && !/^923\d{9}$/.test(normalizePhone(row.phone)))) throw new Error();
      row.phone = normalizePhone(row.phone || '');
      row.name = row.name.trim();
    }
    for (const row of ledger.transactions) {
      const group = partyType(row.type);
      if (!Number.isInteger(row.amount) || row.amount < 1 || row.amount > 999999999 ||
          typeof row.date !== 'string' || !Number.isFinite(Date.parse(row.date)) ||
          (row.note != null && (typeof row.note !== 'string' || row.note.length > 200)) ||
          (group ? !ids[group].has(row.party) : !cashTypes.has(row.type) || row.party)) throw new Error();
      row.date = new Date(row.date).toISOString();
      row.note ??= '';
    }
    return ledger;
  } catch {
    throw new Error('invalid');
  }
}

export function restoreOperations(ledger, current) {
  return groups.flatMap(collection => {
    const existing = new Set(current[collection].map(row => row.clientId));
    return ledger[collection].filter(row => !existing.has(row.clientId))
      .map(row => ({ collection, action: 'restore', clientId: row.clientId, data: row }));
  });
}
