import { parseTranscript } from './records.js';

const PDFJS_VERSION = '4.10.38';
const MAX_FILE_SIZE = 30 * 1024 * 1024;
const MAX_PAGES = 40;

function linesFromTextItems(items, pageWidth) {
  const rows = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;
    let row = rows.find((candidate) => Math.abs(candidate.y - y) < 2.5);
    if (!row) { row = { y, items: [] }; rows.push(row); }
    row.items.push({ x, width: item.width ?? 0, text: item.str.trim() });
  }
  // The registrar's audit PDF centers its header labels, so header coordinates do
  // not match the left edge of each data cell. These normalized boundaries follow
  // the table's body columns and keep adjacent course-code/name cells separate.
  const boundaries = [0, 0.114, 0.235, 0.538, 0.630, 0.748, 0.874].map((value) => value * pageWidth);
  return rows.sort((a, b) => b.y - a.y).map(({ items: rowItems }) => {
    rowItems.sort((a, b) => a.x - b.x);
    const cells = Array(7).fill('');
    for (const item of rowItems) {
      let column = 0;
      while (column < boundaries.length - 1 && item.x >= boundaries[column + 1]) column += 1;
      cells[column] += item.text;
    }
    return cells.join('\t');
  }).filter(Boolean);
}

export async function readPdfText(file) {
  if (!(file instanceof File) || file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    throw new Error('請選擇 PDF 檔案。');
  }
  if (file.size > MAX_FILE_SIZE) throw new Error('PDF 檔案需小於 30 MB。');
  const pdfjs = await import(`https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.mjs`;
  const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  if (document.numPages > MAX_PAGES) throw new Error(`此功能最多處理 ${MAX_PAGES} 頁 PDF。`);
  const pages = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(linesFromTextItems(content.items, page.getViewport({ scale: 1 }).width).join('\n'));
  }
  const text = pages.join('\n\f\n');
  if (text.replace(/\s/g, '').length < 80) {
    throw new Error('PDF 內沒有足夠的可選取文字。請使用校務系統匯出的文字型 PDF；掃描影像 PDF 目前無法判讀。');
  }
  return { text, pageCount: document.numPages };
}

export function parseGraduationRecordPdf(text, offerings, existingRecords = []) {
  const flattened = String(text).replace(/\s+/g, ' ');
  const metadataLine = String(text).split(/\r?\n/).find((line) => /學號/.test(line) && /姓名/.test(line) && /系所/.test(line)) ?? flattened;
  const metadata = metadataLine.replace(/\f/g, ' ');
  const studentId = metadata.match(/學號\s*[:：]?\s*(\d{7,12})/)?.[1] ?? '';
  const studentName = metadata.match(/姓名\s*[:：]?\s*([^、,，\t]+?)(?=\s*(?:、|,|，|系所\s*[:：]|$))/)?.[1]?.trim() ?? '';
  const departmentName = metadata.match(/系所\s*[:：]?\s*([^、,，\t]+?)(?=\s*(?:、|,|，|特別提醒|畢業審核|$))/)?.[1]?.trim() ?? '';
  const records = parseTranscript(text, offerings, existingRecords).map((record) => ({
    ...record,
    status: record.status === '待確認' && /未到|未輸入|未登錄|not entered/i.test(record.gradeLabel ?? '') ? '修習中' : record.status,
    sourceType: 'pdf-import',
  }));
  if (!records.length) throw new Error('找不到修課表格資料。請確認 PDF 是畢業審核紀錄表，且包含課號、學期、學分及成績欄位。');
  return {
    student: { studentId, name: studentName, departmentName },
    records,
  };
}
