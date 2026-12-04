import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dataDir = join(root, 'data', '1152');
const entries = (await readdir(dataDir)).filter((name) => /^offerings_1152_.*\.txt$/i.test(name)).sort();
const sourceRows = (await readFile(join(dataDir, 'sources.csv'), 'utf8')).trim().split(/\r?\n/).slice(1);
const sourceByFile = new Map(sourceRows.map((line) => {
  const [prefix, prefixFile, , unit, deptKey, , , , , source] = line.split(',');
  return [prefixFile, { prefix, unit, deptKey, source }];
}));
const offerings = [];
const metadata = [];
const weekdayCodes = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const meetingPattern = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s*([0-9A-Z]+)\/(.+)$/i;

for (const sourceFile of entries) {
  const raw = (await readFile(join(dataDir, sourceFile), 'utf8')).replace(/\r/g, '');
  const semester = raw.match(/^Semester:\s*(\d+)/m)?.[1] ?? '';
  const retrievedAt = raw.match(/^Retrieved:\s*(\d{4}-\d{2}-\d{2})/m)?.[1] ?? '';
  const declaredRows = Number(raw.match(/^Course rows:\s*(\d+)/m)?.[1] ?? 0);
  const sourceInfo = sourceByFile.get(sourceFile) ?? {};
  metadata.push({ sourceFile, semester, retrievedAt, declaredRows, ...sourceInfo });
  const start = raw.indexOf('\n\n') + 2;
  const lines = raw.slice(start).split('\n');
  const starts = [];
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (/^\d{5}$/.test(lines[i].trim()) && /^[A-Z]{2,4}\d{3,5}(?:-[A-Z0-9*]+)?$/i.test(lines[i + 1]?.trim() ?? '')) starts.push(i);
  }
  for (let row = 0; row < starts.length; row += 1) {
    const block = lines.slice(starts[row], starts[row + 1] ?? lines.length).map((line) => line.trim()).filter(Boolean);
    const serial = block[0];
    const codeIndex = 1;
    const courseCode = block[codeIndex];
    const courseNameZh = block[2] ?? '';
    const courseNameEn = block[3] ?? '';
    const fields = block.slice(4);
    const creditIndex = fields.findIndex((value) => /^\d+(?:\.\d+)?$/.test(value));
    const credits = creditIndex >= 0 ? Number(fields[creditIndex]) : null;
    const tail = creditIndex >= 0 ? fields.slice(creditIndex + 1) : [];
    const meetingSlots = [];
    const unparsedTimes = [];
    for (const value of tail) {
      const match = value.match(meetingPattern);
      if (match) {
        const periodCodes = [...match[2].toUpperCase()];
        meetingSlots.push({ weekday: weekdayCodes[match[1][0].toUpperCase() + match[1].slice(1).toLowerCase()], weekdayName: match[1], periods: periodCodes, room: match[3] });
      } else if (/(Mon|Tue|Wed|Thu|Fri|Sat|Sun|週[一二三四五六日天])/.test(value) && !['分發條件'].includes(value)) {
        unparsedTimes.push(value);
      }
    }
    const flags = fields.filter((value) => value.startsWith('[') || /不開放初選/.test(value));
    const status = flags.some((value) => value.includes('不開放初選')) ? '不開放初選' : '開放資料未標示';
    const requiredOrElective = tail.find((value) => /^(必修|選修)$/.test(value)) ?? '未標示';
    const termLength = tail.find((value) => /^(半|全)$/.test(value)) ?? '未標示';
    const creditIndexInTail = tail.findIndex((value) => /^(必修|選修)$/.test(value));
    const quotaIndex = creditIndexInTail >= 0 ? creditIndexInTail + 2 : -1;
    const capacityOrQuotaText = quotaIndex >= 0 ? (tail[quotaIndex] ?? '') : '';
    const distributionAt = tail.indexOf('分發條件');
    const outlineAt = tail.indexOf('課程綱要');
    const distributionConditionText = distributionAt >= 0 ? tail.slice(distributionAt + 1, outlineAt >= 0 ? outlineAt : undefined).join(' ').trim() : '';
    const instructor = creditIndex > 0 ? fields.slice(0, creditIndex).filter((value) => !value.startsWith('[') && !/^(與.+合班上課|本課程為|非大一生|任課老師為)/.test(value)).at(-1) ?? '' : '';
    const timeStatus = unparsedTimes.length ? '需人工確認' : meetingSlots.length ? '可解析' : '無法辨識';
    const distributionStatus = !distributionConditionText || /^[\s。；;，,]*$/.test(distributionConditionText) ? '未標示限制' : '待確認';
    offerings.push({
      id: `${serial}:${courseCode}`, semester, sourceFile, sourcePrefix: sourceInfo.prefix ?? '', sourceUnit: sourceInfo.unit ?? '', sourceUrl: sourceInfo.source ?? '', sourceRowId: serial,
      courseCode, section: courseCode.includes('-') ? courseCode.split('-').at(-1) : '', courseNameZh, courseNameEn, instructor,
      credits, meetingSlots, unparsedTimes, requiredOrElective, termLength, capacityOrQuotaText,
      offeringStatus: status, distributionConditionText, distributionStatus, timeStatus, retrievedAt,
    });
  }
}

const declaredTotal = metadata.reduce((sum, file) => sum + file.declaredRows, 0);
await writeFile(join(dataDir, 'offerings.json'), JSON.stringify({ version: '1152-2026-12-02', semester: '1152', retrievedAt: '2026-12-02', declaredTotal, files: metadata, offerings }, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ files: entries.length, parsed: offerings.length, declaredTotal, notOpen: offerings.filter((item) => item.offeringStatus === '不開放初選').length, scheduleable: offerings.filter((item) => item.timeStatus === '可解析').length }));

const rulesRoot = join(root, 'Required_Subjects');
const ruleIndex = [];
for (const year of await readdir(rulesRoot, { withFileTypes: true })) {
  if (!year.isDirectory() || !/^\d{3}$/.test(year.name)) continue;
  for (const file of await readdir(join(rulesRoot, year.name))) {
    if (!file.endsWith('.json')) continue;
    try {
      const rule = JSON.parse(await readFile(join(rulesRoot, year.name, file), 'utf8'));
      ruleIndex.push({
        entryYear: Number(year.name), departmentId: rule.program?.departmentId ?? rule.program?.departmentCode ?? file.split('_')[0],
        departmentName: rule.program?.department ?? rule.program?.title ?? file,
        programType: rule.program?.programType ?? 'department', file: `Required_Subjects/${year.name}/${file}`,
      });
    } catch { /* Invalid JSON is omitted; the app reports the rule as unavailable. */ }
  }
}
await writeFile(join(root, 'data', 'requirements-index.json'), JSON.stringify(ruleIndex, null, 2) + '\n', 'utf8');
