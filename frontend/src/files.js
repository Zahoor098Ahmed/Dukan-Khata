import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import { maxBackupBytes, parseBackup } from './backup-format';
import { reportHtml, reportWorkbook } from './report-export';

async function send(uri, mimeType, UTI) {
  if (!await Sharing.isAvailableAsync()) throw new Error('server');
  await Sharing.shareAsync(uri, { mimeType, UTI });
}

export async function pdf(title, rows, rtl) {
  let file;
  try {
    const { base64 } = await Print.printToFileAsync({ html: reportHtml(title, rows, rtl), base64: true });
    if (!base64?.startsWith('JVBERi0')) throw new Error('Invalid PDF output');
    // Write inside this project's cache so Expo Go can grant access to the recipient.
    file = new File(Paths.cache, 'dukaan-khata-report-' + randomUUID() + '.pdf');
    await file.write(base64, { encoding: 'base64' });
  } catch (cause) {
    throw new Error('pdfCreateFailed', { cause });
  }
  try {
    await send(file.uri, 'application/pdf', 'com.adobe.pdf');
  } catch (cause) {
    throw new Error('pdfShareFailed', { cause });
  }
}
export async function excel(rows, name) {
  const file = new File(Paths.cache, 'dukaan-khata-' + name + '.xlsx');
  await file.write(reportWorkbook(rows));
  await send(file.uri, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'org.openxmlformats.spreadsheetml.sheet');
}
export async function backup({ ledger, pendingOperations }) {
  const date = new Date().toISOString().slice(0, 10);
  const file = new File(Paths.cache, 'dukaan-khata-backup-' + date + '.json');
  await file.write(JSON.stringify({ version: 1, ledger, pendingOperations }));
  if (file.size > maxBackupBytes) {
    file.delete();
    throw new Error('backupTooLarge');
  }
  await send(file.uri, 'application/json', 'public.json');
}
export async function readBackup() {
  const selection = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', 'application/octet-stream'],
    copyToCacheDirectory: true
  });
  if (selection.canceled) return null;
  const file = new File(selection.assets[0].uri);
  if ((selection.assets[0].size ?? file.size) > maxBackupBytes) throw new Error('backupTooLarge');
  return parseBackup(await file.text());
}
