import { partyType } from './math.js';

export const groups = ['customers', 'suppliers', 'transactions'];
export const blank = Object.fromEntries(groups.map(group => [group, []]));
const batchSize = 60;
const epoch = '1970-01-01T00:00:00.000Z';
const firstSync = { cursor: null, failures: 0, retryAt: 0, error: '' };
const placeholders = groups.map(() => '?').join(',');
const parse = row => row ? JSON.parse(row) : null;
const timestamp = (value, fallback = epoch) => {
  const ms = Date.parse(value ?? '');
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
};

function compare(a, b) {
  return (a.updatedAt || epoch).localeCompare(b.updatedAt || epoch) ||
    (a.mutationId || '').localeCompare(b.mutationId || '');
}
function newer(a, b) {
  if (!a) return b;
  return !b || compare(a, b) >= 0 ? a : b;
}

export async function initializeLedger(db) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS ledger_records (
      phone TEXT NOT NULL, collection TEXT NOT NULL, client_id TEXT NOT NULL,
      record_json TEXT NOT NULL, server_json TEXT,
      PRIMARY KEY (phone, collection, client_id)
    );
    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL, collection TEXT NOT NULL,
      client_id TEXT NOT NULL, mutation_id TEXT NOT NULL UNIQUE, action TEXT NOT NULL,
      record_json TEXT NOT NULL, queued_at INTEGER NOT NULL, rejected INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS queue_pending ON sync_queue (phone, rejected, id);
    CREATE INDEX IF NOT EXISTS queue_record ON sync_queue (phone, collection, client_id, id DESC);
    CREATE TABLE IF NOT EXISTS ledger_sync (
      phone TEXT PRIMARY KEY, cursor TEXT, failures INTEGER NOT NULL DEFAULT 0,
      retryAt INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', migrated INTEGER NOT NULL DEFAULT 0
    );
  `);
}

async function recordRow(db, phone, collection, clientId) {
  return db.getFirstAsync(
    'SELECT record_json, server_json FROM ledger_records WHERE phone = ? AND collection = ? AND client_id = ?',
    phone, collection, clientId
  );
}
async function putRecord(db, phone, collection, row, confirmed) {
  await db.runAsync(
    `INSERT INTO ledger_records (phone, collection, client_id, record_json, server_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (phone, collection, client_id)
     DO UPDATE SET record_json = excluded.record_json, server_json = excluded.server_json`,
    phone, collection, row.clientId, JSON.stringify(row), confirmed ? JSON.stringify(confirmed) : null
  );
}
async function optimistic(db, phone, change, uuid, now, rejected = false) {
  const { collection, clientId } = change;
  const action = change.action === 'edit' ? 'update' : change.action;
  const existing = await recordRow(db, phone, collection, clientId);
  const previous = parse(existing?.record_json);
  if (action === 'restore' && previous) return false;
  const updatedAt = new Date(Math.max(now, (Date.parse(previous?.updatedAt) || 0) + 1)).toISOString();
  const importedCreation = timestamp(change.data?.createdAt, updatedAt);
  const createdAt = previous?.createdAt || (importedCreation <= updatedAt ? importedCreation : updatedAt);
  const mutationId = uuid();
  const record = {
    ...previous, ...(action === 'delete' ? {} : change.data), clientId, mutationId,
    createdAt, updatedAt, deletedAt: action === 'delete' ? updatedAt : null
  };
  await putRecord(db, phone, collection, record, parse(existing?.server_json));
  await db.runAsync(
    `INSERT INTO sync_queue (phone, collection, client_id, mutation_id, action, record_json, queued_at, rejected)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    phone, collection, clientId, mutationId, action, JSON.stringify(record), now, Number(rejected)
  );
  return true;
}

export async function migrateLedger(db, phone, legacy, uuid, now = Date.now()) {
  await db.withExclusiveTransactionAsync(async tx => {
    const state = await tx.getFirstAsync('SELECT migrated FROM ledger_sync WHERE phone = ?', phone);
    if (state?.migrated) return;
    for (const collection of groups) {
      for (const row of legacy?.base?.[collection] || []) {
        const createdAt = timestamp(row.createdAt || row.date);
        const record = { ...row, createdAt, updatedAt: timestamp(row.updatedAt, createdAt) };
        await putRecord(tx, phone, collection, record, record);
      }
    }
    for (const [queue, rejected] of [[legacy?.rejected, true], [legacy?.queue, false]]) {
      for (const change of queue || []) {
        const queuedAt = change.action === 'create' && change.collection === 'transactions'
          ? Math.min(now, Date.parse(change.data?.date) || now) : now;
        await optimistic(tx, phone, change, uuid, queuedAt, rejected);
      }
    }
    await tx.runAsync(`INSERT INTO ledger_sync (phone, migrated) VALUES (?, 1)
      ON CONFLICT (phone) DO UPDATE SET migrated = 1`, phone);
  });
}
export async function queueChanges(db, phone, changes, uuid, now = Date.now()) {
  let queued = 0;
  await db.withExclusiveTransactionAsync(async tx => {
    let count = 0;
    for (const change of changes) {
      if (await optimistic(tx, phone, change, uuid, now)) count++;
    }
    queued = count;
  });
  return queued;
}

export async function ledgerView(db, phone) {
  const rows = await db.getAllAsync(
    `SELECT collection, record_json FROM ledger_records
     WHERE phone = ? AND collection IN (${placeholders})`, phone, ...groups
  );
  const data = Object.fromEntries(groups.map(group => [group, []]));
  for (const row of rows) {
    const record = parse(row.record_json);
    if (!record.deletedAt) data[row.collection].push(record);
  }
  const parties = Object.fromEntries(groups.slice(0, 2).map(group =>
    [group, new Set(data[group].map(row => row.clientId))]
  ));
  data.transactions = data.transactions.filter(row => {
    const group = partyType(row.type);
    return !group || parties[group].has(row.party);
  });
  const stats = await db.getFirstAsync(
    'SELECT COUNT(*) AS pending, MIN(queued_at) AS oldest, COALESCE(SUM(rejected), 0) AS rejected FROM sync_queue WHERE phone = ?',
    phone
  );
  return { data, ...stats, ...(await syncState(db, phone)) };
}

export async function syncState(db, phone) {
  return await db.getFirstAsync('SELECT cursor, failures, retryAt, error FROM ledger_sync WHERE phone = ?', phone) || firstSync;
}

async function reconcile(db, phone, collection, clientId, incoming) {
  const existing = await recordRow(db, phone, collection, clientId);
  const confirmed = newer(incoming, parse(existing?.server_json));
  const queued = await db.getFirstAsync(
    `SELECT record_json FROM sync_queue WHERE phone = ? AND collection = ? AND client_id = ?
     ORDER BY id DESC LIMIT 1`, phone, collection, clientId
  );
  const record = newer(parse(queued?.record_json), confirmed);
  if (record) await putRecord(db, phone, collection, record, confirmed);
  else await db.runAsync('DELETE FROM ledger_records WHERE phone = ? AND collection = ? AND client_id = ?', phone, collection, clientId);
}

async function takeBatch(db, phone) {
  const state = await syncState(db, phone);
  const rows = await db.getAllAsync(
    'SELECT collection, action, record_json FROM sync_queue WHERE phone = ? AND rejected = 0 ORDER BY id LIMIT ?',
    phone, batchSize
  );
  const operations = rows.map(row => {
    const { clientId, createdAt, updatedAt, mutationId, ...data } = parse(row.record_json);
    return { collection: row.collection, action: row.action, clientId, createdAt, updatedAt, mutationId, data };
  });
  return { operations, lastSyncedAt: state.cursor };
}

async function settleBatch(db, phone, batch, reply) {
  if (!reply || !Array.isArray(reply.confirmed) || !Array.isArray(reply.rejected) ||
      !groups.every(group => Array.isArray(reply.changes?.[group])) || !Number.isFinite(Date.parse(reply.lastSyncedAt))) {
    throw new Error('server');
  }
  const rejected = new Set(reply.rejected);
  const confirmed = new Map();
  for (const { collection, record } of reply.confirmed) {
    if (!groups.includes(collection) || !record?.clientId) throw new Error('server');
    confirmed.set(collection + ':' + record.clientId, record);
  }
  if (batch.operations.some(row => !rejected.has(row.mutationId) && !confirmed.has(row.collection + ':' + row.clientId))) {
    throw new Error('server');
  }
  await db.withExclusiveTransactionAsync(async tx => {
    const touched = new Map();
    function touch(collection, clientId, record = null) {
      const key = collection + ':' + clientId;
      touched.set(key, { collection, clientId, record: newer(record, touched.get(key)?.record) });
    }
    for (const row of batch.operations) {
      const sql = rejected.has(row.mutationId) ? 'UPDATE sync_queue SET rejected = 1' : 'DELETE FROM sync_queue';
      await tx.runAsync(sql + ' WHERE phone = ? AND mutation_id = ?', phone, row.mutationId);
      touch(row.collection, row.clientId, confirmed.get(row.collection + ':' + row.clientId));
    }
    for (const collection of groups) {
      for (const record of reply.changes[collection]) touch(collection, record.clientId, record);
    }
    for (const { collection, clientId, record } of touched.values()) await reconcile(tx, phone, collection, clientId, record);
    await tx.runAsync(
      `INSERT INTO ledger_sync (phone, cursor) VALUES (?, ?)
       ON CONFLICT (phone) DO UPDATE SET cursor = MAX(COALESCE(cursor, ''), excluded.cursor),
       failures = 0, retryAt = 0, error = ''`,
      phone, timestamp(reply.lastSyncedAt)
    );
  });
}

export async function drainQueue(db, phone, send, onProgress = () => {}, maxBatches = 25) {
  for (let index = 0; index < maxBatches; index++) {
    const batch = await takeBatch(db, phone);
    if (index > 0 && !batch.operations.length) break;
    await settleBatch(db, phone, batch, await send(batch));
    onProgress();
    if (!batch.operations.length) break;
  }
}
export async function recordSyncFailure(db, phone, error, now = Date.now()) {
  await db.withExclusiveTransactionAsync(async tx => {
    const { failures } = await syncState(tx, phone);
    const delay = Math.min(300000, 2000 * 2 ** Math.min(failures, 8));
    await tx.runAsync(
      `INSERT INTO ledger_sync (phone, failures, retryAt, error) VALUES (?, ?, ?, ?)
       ON CONFLICT (phone) DO UPDATE SET failures = excluded.failures, retryAt = excluded.retryAt, error = excluded.error`,
      phone, failures + 1, now + delay, error
    );
  });
}
export async function clearRejectedChanges(db, phone) {
  await db.withExclusiveTransactionAsync(async tx => {
    const rows = await tx.getAllAsync(
      'SELECT DISTINCT collection, client_id FROM sync_queue WHERE phone = ? AND rejected = 1', phone
    );
    await tx.runAsync('DELETE FROM sync_queue WHERE phone = ? AND rejected = 1', phone);
    for (const row of rows) await reconcile(tx, phone, row.collection, row.client_id);
  });
}
export async function backupLedger(db, phone) {
  let snapshot;
  await db.withExclusiveTransactionAsync(async tx => {
    const { data: ledger } = await ledgerView(tx, phone);
    const rows = await tx.getAllAsync(
      'SELECT collection, action, record_json FROM sync_queue WHERE phone = ? ORDER BY id', phone
    );
    const pendingOperations = rows.map(row => ({
      collection: row.collection, action: row.action, record: parse(row.record_json)
    }));
    snapshot = { ledger, pendingOperations };
  });
  return snapshot;
}

export async function eraseLocalLedger(db, phone) {
  await db.withExclusiveTransactionAsync(async tx => {
    await tx.runAsync('DELETE FROM sync_queue WHERE phone = ?', phone);
    await tx.runAsync('DELETE FROM ledger_records WHERE phone = ?', phone);
    await tx.runAsync('DELETE FROM ledger_sync WHERE phone = ?', phone);
  });
}
