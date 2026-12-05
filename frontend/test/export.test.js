import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { parseBackup, restoreOperations } from '../src/backup-format.js';
import { hasCustomerDues } from '../src/math.js';
import { reportHtml, reportWorkbook } from '../src/report-export.js';

const customerId = '6014a855-f5dd-4597-aeeb-c4b190cb93ea';
const entryId = 'd4c34743-c479-41a8-a063-166c2773c5dc';
const bill = { clientId: entryId, type: 'credit_given', amount: 500, party: customerId, date: '2026-12-04T05:00:00Z' };
const customer = { clientId: customerId, name: ' Ali ', phone: '0300 0000001' };
const ledger = { customers: [customer], suppliers: [], transactions: [bill] };
const backup = data => JSON.stringify({ version: 1, ledger: data, pendingOperations: [] });

test('backup restore normalizes values and only adds missing rows', () => {
  const parsed = parseBackup('\uFEFF' + backup(ledger));
  assert.equal(parsed.customers[0].name, 'Ali');
  assert.equal(parsed.customers[0].phone, '923000000001');
  assert.equal(parsed.transactions[0].date, '2026-12-04T05:00:00.000Z');
  assert.deepEqual(restoreOperations(parsed, { ...parsed, transactions: [] }).map(({ clientId }) => clientId), [entryId]);
  assert.deepEqual(restoreOperations(parsed, parsed), []);
  assert.throws(() => parseBackup(backup({ ...ledger, customers: [] })), /invalid/);
  assert.throws(() => parseBackup(backup({ ...ledger, customers: [customer, customer] })), /invalid/);
});

test('weekly reminder finds individually unpaid customers even with an overpayment elsewhere', () => {
  assert.equal(hasCustomerDues([bill, { type: 'payment_received', party: 'other', amount: 800 }]), true);
  assert.equal(hasCustomerDues([bill, { type: 'payment_received', party: customerId, amount: 500 }]), false);
  assert.equal(hasCustomerDues([{ type: 'stock_credit', party: 'supplier', amount: 500 }]), false);
});

test('PDF markup escapes ledger labels and supports right-to-left reports', () => {
  const html = reportHtml('Profit & sales', [['<shop>', 'Rs 500']], true);
  assert.match(html, /dir="rtl"/);
  assert.match(html, /Profit &amp; sales/);
  assert.match(html, /&lt;shop&gt;/);
  assert.doesNotMatch(html, /<shop>/);
});

test('Excel archive contains addressed numeric cells and stores leading equals as text', () => {
  const workbook = unzipSync(reportWorkbook([['Monthly report'], ['=2+2', 500], Array(27).fill('x')]));
  assert.ok(workbook['[Content_Types].xml']);
  assert.ok(workbook['xl/_rels/workbook.xml.rels']);
  const sheet = strFromU8(workbook['xl/worksheets/sheet1.xml']);
  assert.match(sheet, /<c r="B2"><v>500<\/v><\/c>/);
  assert.match(sheet, /<c r="A2" t="inlineStr"><is><t xml:space="preserve">=2\+2<\/t>/);
  assert.match(sheet, /<c r="AA3"/);
  assert.doesNotMatch(sheet, /<f>/);
});
