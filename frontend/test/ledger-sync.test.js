import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  backupLedger, clearRejectedChanges, drainQueue, eraseLocalLedger, initializeLedger, ledgerView, migrateLedger, queueChanges, recordSyncFailure
} from '../src/ledger-store.js';
import { parseBackup, restoreOperations } from '../src/backup-format.js';
import { localReport, monthKey } from '../src/math.js';

function connect(file = ':memory:') {
  const db = new DatabaseSync(file);
  const handle = {
    execAsync: async sql => db.exec(sql),
    getFirstAsync: async (sql, ...args) => db.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
    runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
    withExclusiveTransactionAsync: async task => {
      db.exec('BEGIN IMMEDIATE');
      try {
        await task(handle);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close()
  };
  return handle;
}

const account = '923001234567';
const sale = (amount, clientId = randomUUID()) => ({
  collection: 'transactions', clientId, action: 'create',
  data: { type: 'sale', amount, date: new Date().toISOString() }
});
const noChanges = { customers: [], suppliers: [], transactions: [] };
const emptyReply = { rejected: [], confirmed: [], changes: noChanges, lastSyncedAt: new Date().toISOString() };

test('an offline entry survives a restart without waiting for connectivity', async t => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'dukaan-ledger-'));
  let db;
  t.after(() => { db?.close(); rmSync(temp, { recursive: true, force: true }); });
  const file = path.join(temp, 'ledger.db');
  db = connect(file);
  await initializeLedger(db);
  const operation = sale(500);
  const now = Date.now() - 4 * 86400000;
  await queueChanges(db, account, [operation], randomUUID, now);
  await assert.rejects(drainQueue(db, account, async () => { throw new Error('network'); }), /network/);
  db.close();
  db = connect(file);
  await initializeLedger(db);
  const view = await ledgerView(db, account);
  assert.equal(view.pending, 1);
  assert.equal(view.oldest, now);
  assert.equal(view.data.transactions[0].clientId, operation.clientId);
  assert.equal(view.data.transactions[0].createdAt, new Date(now).toISOString());
  assert.equal(view.data.transactions[0].updatedAt, new Date(now).toISOString());
  assert.equal((await ledgerView(db, '923001234568')).data.transactions.length, 0);
  const backup = await backupLedger(db, account);
  assert.equal(backup.ledger.transactions[0].clientId, operation.clientId);
  assert.equal(backup.pendingOperations[0].record.clientId, operation.clientId);
});

test('legacy data and pending operations migrate once, with backoff persisted locally', async t => {
  const db = connect();
  t.after(() => db.close());
  await initializeLedger(db);
  const queued = sale(200);
  const legacy = { base: { transactions: [{ ...sale(50).data, clientId: randomUUID() }] }, queue: [queued] };
  await migrateLedger(db, account, legacy, randomUUID);
  await migrateLedger(db, account, legacy, randomUUID);
  for (let index = 0; index < 3; index++) await recordSyncFailure(db, account, 'network', 10000);
  const view = await ledgerView(db, account);
  assert.equal(view.pending, 1);
  assert.deepEqual(view.data.transactions.map(row => row.amount).sort(), [200, 50]);
  assert.equal(view.failures, 3);
  assert.equal(view.retryAt, 18000);
});

test('a save during an in-flight sync survives acknowledgment of the older operation', async t => {
  const db = connect();
  t.after(() => db.close());
  await initializeLedger(db);
  const original = sale(500);
  await queueChanges(db, account, [original], randomUUID);
  await drainQueue(db, account, async ({ operations }) => {
    const [op] = operations;
    await queueChanges(db, account, [{ ...original, action: 'edit', data: { ...original.data, amount: 900 } }], randomUUID);
    return { ...emptyReply, confirmed: [{ collection: op.collection, record: {
      ...op.data, clientId: op.clientId, mutationId: op.mutationId, createdAt: op.createdAt, updatedAt: op.updatedAt
    } }] };
  }, undefined, 1);
  assert.equal((await ledgerView(db, account)).data.transactions[0].amount, 900);
  assert.equal((await ledgerView(db, account)).pending, 1);
  await drainQueue(db, account, async ({ operations }) => ({
    ...emptyReply, rejected: operations.map(op => op.mutationId)
  }));
  assert.equal((await ledgerView(db, account)).rejected, 1);
  await clearRejectedChanges(db, account);
  assert.equal((await ledgerView(db, account)).data.transactions[0].amount, 500);
  assert.equal((await ledgerView(db, account)).pending, 0);
});

const api = process.env.DUKAAN_SYNC_TEST_API;
async function shop(t) {
  const database = connect();
  t.after(() => database.close());
  await initializeLedger(database);
  const phone = '923' + randomInt(1_000_000_000).toString().padStart(9, '0');
  const code = process.env.DUKAAN_TEST_SMS_CODE;
  if (code) {
    const sent = await fetch(api + '/auth/verification/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone })
    });
    assert.equal(sent.status, 200);
  }
  const registered = await fetch(api + '/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin: '4825', code })
  });
  assert.equal(registered.status, 200);
  const { token } = await registered.json();
  const call = async (route, data) => {
    const response = await fetch(api + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: data === undefined ? undefined : JSON.stringify(data)
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  return { database, phone, token, call, send: batch => call('/sync', batch), read: () => call('/ledger') };
}

test('account removal clears the named shop’s SQLite records and pending operations', async t => {
  const database = connect();
  t.after(() => database.close());
  await initializeLedger(database);
  const deleted = '923001234569';
  const other = '923001234570';
  await queueChanges(database, deleted, [sale(500)], randomUUID);
  await queueChanges(database, other, [sale(700)], randomUUID);
  await recordSyncFailure(database, deleted, 'network');
  await eraseLocalLedger(database, deleted);
  assert.equal((await ledgerView(database, deleted)).data.transactions.length, 0);
  assert.equal((await ledgerView(database, deleted)).pending, 0);
  assert.equal((await ledgerView(database, deleted)).retryAt, 0);
  assert.equal((await ledgerView(database, other)).data.transactions[0].amount, 700);
});

test('shop workflow reconciles both ledgers, reports, sharing, deletion undo and backup restore', { skip: !api }, async t => {
  const { database, phone, token, call, send, read } = await shop(t);
  const month = monthKey();
  const person = { collection: 'customers', action: 'create', clientId: randomUUID(), data: { name: 'Ali & Sons' } };
  const vendor = { collection: 'suppliers', action: 'create', clientId: randomUUID(), data: { name: 'Supplier' } };
  const transaction = (type, amount, party = null) => ({
    collection: 'transactions', clientId: randomUUID(), action: 'create',
    data: { type, amount, party, date: new Date().toISOString() }
  });
  const credit = transaction('credit_given', 1200, person.clientId);
  const receipt = transaction('payment_received', 500, person.clientId);
  const stock = transaction('stock_credit', 600, vendor.clientId);
  const payment = transaction('payment_made', 100, vendor.clientId);
  const cash = transaction('sale', 1000);
  const expense = transaction('expense', 200);
  await queueChanges(database, phone, [person, vendor, credit, receipt, stock, payment, cash, expense], randomUUID);
  const expected = { receivable: 700, payable: 500, sales: 2200, stock: 600, expenses: 200, profit: 1400, net: 200 };
  assert.deepEqual(localReport((await ledgerView(database, phone)).data.transactions, month), expected);
  await drainQueue(database, phone, send);
  assert.deepEqual(await call('/reports/monthly?month=' + month), expected);
  const { url } = await call('/share/customer/' + person.clientId, { language: 'en' });
  assert.equal(new URL(url).origin, new URL(api).origin);
  const sheet = await fetch(url);
  assert.equal(sheet.status, 200);
  assert.match(await sheet.text(), /Ali &amp; Sons[\s\S]*Rs 700/);
  const another = await shop(t);
  const hidden = await fetch(api + '/share/customer/' + person.clientId, {
    method: 'POST', headers: { Authorization: 'Bearer ' + another.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: 'en' })
  });
  assert.equal(hidden.status, 404);
  assert.equal((await fetch(api + '/ledger')).status, 401);
  const login = pin => fetch(api + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin })
  });
  assert.equal((await login('1111')).status, 401);
  assert.equal((await login('4825')).status, 200);

  const oldBackup = parseBackup(JSON.stringify({ version: 1, ...await backupLedger(database, phone) }));
  await queueChanges(database, phone, [{ ...receipt, action: 'edit', data: { ...receipt.data, amount: 600 } }], randomUUID);
  await queueChanges(database, phone, [{ ...expense, action: 'delete' }], randomUUID);
  await drainQueue(database, phone, send);
  assert.equal((await read()).transactions.length, 5);
  assert.equal((await call('/reports/monthly?month=' + month)).receivable, 600);

  const second = connect();
  t.after(() => second.close());
  await initializeLedger(second);
  await queueChanges(second, phone, restoreOperations(oldBackup, (await ledgerView(second, phone)).data), randomUUID);
  await drainQueue(second, phone, send);
  const restored = await ledgerView(second, phone);
  assert.equal(restored.pending, 0);
  assert.equal(restored.data.transactions.find(row => row.clientId === receipt.clientId).amount, 600);
  assert.equal(restored.data.transactions.some(row => row.clientId === expense.clientId), false);
  assert.equal(await queueChanges(second, phone, restoreOperations(oldBackup, restored.data), randomUUID), 0);

  await queueChanges(database, phone, [{ ...expense, action: 'edit' }], randomUUID);
  await drainQueue(database, phone, send);
  assert.equal((await read()).transactions.length, 6);
  assert.equal((await call('/reports/monthly?month=' + month)).expenses, 200);
  assert.equal((await fetch(api + '/ledger', { headers: { Authorization: 'Bearer ' + token } })).status, 200);
});

test('offline create reconnects to one server record when acknowledgment is lost', { skip: !api }, async t => {
  const { database, phone, send, read, call } = await shop(t);
  const change = sale(500);
  await queueChanges(database, phone, [change], randomUUID);
  assert.equal((await read()).transactions.length, 0);
  await assert.rejects(drainQueue(database, phone, async batch => {
    await send(batch);
    throw new Error('network');
  }), /network/);
  assert.equal((await ledgerView(database, phone)).pending, 1);
  await drainQueue(database, phone, send);
  const server = (await read()).transactions;
  assert.equal(server.length, 1);
  assert.equal(server[0].clientId, change.clientId);
  assert.equal(Object.hasOwn(server[0], 'audit'), false);
  const { entries } = await call('/ledger/activity');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].clientId, change.clientId);
  assert.equal(entries[0].actor, 'owner');
  assert.equal(entries[0].action, 'create');
  assert.equal((await ledgerView(database, phone)).pending, 0);
});

test('500 SQLite operations sync in batches and pull into a second local ledger', { skip: !api }, async t => {
  const { database, phone, send, read } = await shop(t);
  const sales = Array.from({ length: 500 }, (_, index) => sale(index + 1));
  await queueChanges(database, phone, sales, randomUUID);
  assert.equal((await ledgerView(database, phone)).pending, 500);
  const sizes = [];
  await drainQueue(database, phone, batch => {
    sizes.push(batch.operations.length);
    return send(batch);
  });
  assert.deepEqual(sizes, [60, 60, 60, 60, 60, 60, 60, 60, 20]);
  assert.equal((await ledgerView(database, phone)).pending, 0);
  const server = (await read()).transactions;
  assert.deepEqual(new Set(server.map(row => row.clientId)), new Set(sales.map(row => row.clientId)));
  const second = connect();
  t.after(() => second.close());
  await initializeLedger(second);
  await drainQueue(second, phone, send);
  const view = await ledgerView(second, phone);
  assert.equal(view.data.transactions.length, 500);
  assert.equal(view.data.transactions.reduce((total, row) => total + row.amount, 0), 125250);
});

test('invited staff can create entries once and lose shop access after revocation', { skip: !api }, async t => {
  const owner = await shop(t);
  const staff = await shop(t);
  const { code } = await owner.call('/staff/invite', { label: 'Counter staff' });
  await staff.call('/staff/accept', { code });
  const { shops } = await staff.call('/staff/access');
  const { members } = await owner.call('/staff/access');
  const path = '/staff/shops/' + shops[0].id;
  const headers = { Authorization: 'Bearer ' + staff.token, 'Content-Type': 'application/json' };
  const clientId = randomUUID();
  const entry = { clientId, data: { type: 'sale', amount: 420, date: new Date().toISOString() } };
  await staff.call(path + '/entries', entry);
  await staff.call(path + '/entries', entry);
  assert.equal((await staff.call(path + '/ledger')).transactions.length, 1);
  assert.equal((await staff.read()).transactions.length, 0);
  assert.equal((await owner.read()).transactions[0].amount, 420);
  const { entries } = await owner.call('/ledger/activity');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].actor, 'staff');
  assert.equal(entries[0].actorName, 'Counter staff');
  for (const method of ['PUT', 'DELETE']) {
    const denied = await fetch(api + path + '/entries/' + clientId, { method, headers });
    assert.equal(denied.status, 404);
  }
  await staff.call('/staff/revoke', { id: members[0].id });
  assert.equal((await staff.call(path + '/ledger')).transactions.length, 1);
  await owner.call('/staff/revoke', { id: members[0].id });
  const revoked = await fetch(api + path + '/ledger', { headers });
  assert.equal(revoked.status, 404);
  assert.equal((await staff.call('/staff/access')).shops.length, 0);
});

test('incremental pull applies newer edits and tombstones without replaying the ledger', { skip: !api }, async t => {
  const { database, phone, send, read } = await shop(t);
  const other = connect();
  t.after(() => other.close());
  await initializeLedger(other);
  const original = sale(100);
  const unaffected = sale(50);
  const now = Date.now();
  await queueChanges(database, phone, [original, unaffected], randomUUID, now);
  await drainQueue(database, phone, send);
  await drainQueue(other, phone, send);
  await queueChanges(database, phone, [{ ...original, action: 'edit', data: { ...original.data, amount: 300 } }], randomUUID, now + 2000);
  await queueChanges(other, phone, [{ ...original, action: 'edit', data: { ...original.data, amount: 200 } }], randomUUID, now + 1000);
  await drainQueue(database, phone, send);
  await drainQueue(other, phone, send);
  assert.equal((await ledgerView(other, phone)).data.transactions.find(row => row.clientId === original.clientId).amount, 300);
  await queueChanges(database, phone, [{ ...original, action: 'delete' }], randomUUID, now + 3000);
  await drainQueue(database, phone, send);
  await drainQueue(other, phone, async batch => {
    const reply = await send(batch);
    assert.ok(batch.lastSyncedAt);
    assert.deepEqual(reply.changes.transactions.map(row => row.clientId), [original.clientId]);
    assert.ok(reply.changes.transactions[0].deletedAt);
    return reply;
  });
  assert.equal((await ledgerView(other, phone)).data.transactions.length, 1);
  assert.equal((await read()).transactions.length, 1);
});
