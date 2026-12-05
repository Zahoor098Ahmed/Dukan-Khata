import { strToU8, zipSync } from 'fflate';

const xml = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);

function address(column, row) {
  let reference = '';
  for (let number = column + 1; number > 0; number = Math.floor((number - 1) / 26)) {
    reference = String.fromCharCode(65 + (number - 1) % 26) + reference;
  }
  return reference + (row + 1);
}

export function reportHtml(title, rows, rtl) {
  return '<!DOCTYPE html><html dir="' + (rtl ? 'rtl' : 'ltr') + '"><head><meta charset="utf-8"><style>' +
    'body{font:18px system-ui,sans-serif;color:#142b24;margin:36px}table{width:100%;border-collapse:collapse}' +
    'td{padding:12px;border-bottom:1px solid #b9cebd}td:last-child{text-align:end}</style></head><body><h1>' +
    xml(title) + '</h1><table>' + rows.map(row => '<tr>' + row.map(cell => '<td>' + xml(cell) + '</td>').join('') +
    '</tr>').join('') + '</table></body></html>';
}

export function reportWorkbook(rows) {
  const sheet = rows.map((row, index) => '<row r="' + (index + 1) + '">' + row.map((value, column) =>
    typeof value === 'number' && Number.isFinite(value)
      ? '<c r="' + address(column, index) + '"><v>' + value + '</v></c>'
      : '<c r="' + address(column, index) + '" t="inlineStr"><is><t xml:space="preserve">' +
      xml(value) + '</t></is></c>').join('') + '</row>').join('');
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const archive = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="' + packageNs + '"><Relationship Id="rId1" Type="' + office +
      '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="' + spreadsheet + '" xmlns:r="' + office +
      '"><sheets><sheet name="Dukaan Khata" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + packageNs + '"><Relationship Id="rId1" Type="' + office +
      '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="' + spreadsheet + '"><sheetData>' + sheet + '</sheetData></worksheet>'
  };
  return zipSync(Object.fromEntries(Object.entries(archive).map(([file, text]) => [file, strToU8(text)])));
}
