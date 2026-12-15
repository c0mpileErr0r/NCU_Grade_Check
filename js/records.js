import { baseCourseCode } from './course-service.js';

const courseCodePattern = /\b[A-Z]{2,4}\d{3,5}(?:-[A-Z0-9*]+)?\b/i;
const statusOptions = ['已完成', '修習中', '已選上', '未通過', '停修', '待確認'];

export function statusFromScore(value) {
  const score = Number(value);
  if (!Number.isFinite(score) || score < 0 || score > 100) return '';
  return score >= 60 ? '已完成' : '未通過';
}

function normalizeTerm(value = '') {
  const text = String(value);
  const direct = text.match(/\b(\d{3}[12])\b/);
  if (direct) return direct[1];
  const split = text.match(/\b(\d{3})[-年]?([12])(?:學期)?\b/);
  return split ? `${split[1]}${split[2]}` : '';
}

function inferStatus(text) {
  if (/停修/.test(text)) return '停修';
  if (/未到/.test(text)) return '修習中';
  if (/修習中|進行中/.test(text)) return '修習中';
  if (/已選上|已選課/.test(text)) return '已選上';
  if (/已完成|已修畢|通過|及格|通識/.test(text)) return '已完成';
  return '待確認';
}

function cleanTableCell(value = '') {
  return String(value).replace(/<br\s*\/?>/gi, '\n').split('\n')[0]
    .replace(/<[^>]*>/g, '').replace(/\*\*/g, '').replace(/&nbsp;/gi, ' ').trim();
}

function parseTableRows(text, offerings, existingRecords) {
  const parsed = [];
  const currentOfferingTerm = String(offerings.find((item) => item.semester)?.semester ?? '');
  let term = '';
  let columns = null;
  let wrappedRow = null;
  const codePattern = /^[A-Z]{2,4}\d{3,5}(?:-[A-Z0-9*]+)?$/i;
  const courseAttributePattern = /^(必修|選修|通識|體育|勞動服務|微學分)$/;
  const headerNames = {
    term: /學年學期|學期/, courseCode: /課號|課程代碼/, classSection: /班別|班次/, courseName: /課名|課程名稱/,
    credits: /學分數|學分/, grade: /^(成績|分數)$/, decision: /^判定$/,
  };

  const dataRows = [];
  for (const sourceLine of String(text).split(/\r?\n/)) {
    // Some pasted transcripts use a trailing backslash to represent each line break.
    const line = sourceLine.replace(/\\\s*$/, '');
    const termMatch = line.match(/第\s*(\d{3})\s*學年度\s*第\s*([12])\s*學期/);
    if (termMatch) term = `${termMatch[1]}${termMatch[2]}`;
    if (!line.includes('|') && !line.includes('\t')) continue;
    const isMarkdownRow = line.includes('|');
    const cells = (isMarkdownRow ? line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|') : line.split('\t'))
      .map((cell) => cleanTableCell(cell));
    if (cells.some((cell) => /課號|課程代碼/.test(cell)) && cells.some((cell) => /課名|課程名稱/.test(cell))) {
      if (wrappedRow) dataRows.push(wrappedRow);
      wrappedRow = null;
      columns = {};
      for (const [key, pattern] of Object.entries(headerNames)) {
        const index = cells.findIndex((cell) => pattern.test(cell));
        if (index >= 0) columns[key] = index;
      }
      continue;
    }
    if (!columns) continue;
    const rawCode = cells[columns.courseCode] ?? '';
    if (codePattern.test(rawCode)) {
      if (wrappedRow) dataRows.push(wrappedRow);
      wrappedRow = null;
      const requiredCellCount = Math.max(...Object.values(columns)) + 1;
      if (!isMarkdownRow && cells.length < requiredCellCount) {
        wrappedRow = { cells, term };
      } else dataRows.push({ cells, term });
      continue;
    }
    if (wrappedRow && !isMarkdownRow && line.includes('\t')) {
      // A wrapped course name is often followed by its English line and the remaining TSV cells.
      // If the English line was split again, the next TSV line starts at the course-attribute column.
      const continuation = courseAttributePattern.test(cells[0]) ? cells : cells.slice(1);
      wrappedRow.cells = [...wrappedRow.cells, ...continuation];
      dataRows.push(wrappedRow);
      wrappedRow = null;
      continue;
    }
  }
  if (wrappedRow) dataRows.push(wrappedRow);

  for (const row of dataRows) {
    const { cells } = row;
    term = row.term;
    const rawCode = cells[columns.courseCode] ?? '';
    if (!codePattern.test(rawCode)) continue;
    const classSection = cells[columns.classSection] ?? '';
    const courseCode = classSection && !rawCode.includes('-') ? `${rawCode}-${classSection}` : rawCode;
    const courseName = cells[columns.courseName] ?? '';
    const creditCell = cells[columns.credits] ?? '';
    const credits = /^\d+(?:\.\d+)?$/.test(creditCell) ? Number(creditCell) : '';
    const gradeLabel = cells[columns.grade] ?? '';
    const numericScore = /^\d{1,3}(?:\.\d+)?$/.test(gradeLabel) && Number(gradeLabel) <= 100 ? Number(gradeLabel) : '';
    const status = numericScore !== '' ? statusFromScore(numericScore) : inferStatus(gradeLabel);
    const matches = offerings.filter((offering) => baseCourseCode(offering.courseCode) === baseCourseCode(courseCode));
    const exactMatches = matches.filter((offering) => offering.courseCode.toUpperCase() === courseCode.toUpperCase());
    const uniqueNames = [...new Set(matches.map((offering) => offering.courseNameZh).filter(Boolean))];
    const rowTerm = normalizeTerm(cells[columns.term] ?? '') || row.term;
    const duplicate = parsed.some((record) => baseCourseCode(record.courseCode) === baseCourseCode(courseCode) && record.term === rowTerm)
      || existingRecords.some((record) => record.confirmed && baseCourseCode(record.courseCode) === baseCourseCode(courseCode) && record.term === rowTerm);
    const decision = cells[columns.decision] ?? '';
    const parsedStatus = numericScore !== '' ? statusFromScore(numericScore) : inferStatus(`${gradeLabel} ${decision}`);
    parsed.push({
      id: `draft-${Date.now()}-${parsed.length}-${Math.random().toString(16).slice(2, 6)}`,
      courseCode: courseCode.toUpperCase(), courseName: courseName || (uniqueNames.length === 1 ? uniqueNames[0] : ''),
      term: rowTerm, credits, score: numericScore, gradeLabel: numericScore === '' && gradeLabel !== '-' ? gradeLabel : '', status: parsedStatus || status,
      parseStatus: duplicate ? '重複課號，請修正' : exactMatches.length === 1 ? '表格欄位自動辨識' : matches.length ? '表格課號配對' : rowTerm === currentOfferingTerm ? '課號未在目前開課資料中，請人工核對' : '表格欄位自動辨識',
      confidence: duplicate || (rowTerm === currentOfferingTerm && !matches.length) ? 'low' : term && credits !== '' && status !== '待確認' ? 'high' : 'medium', originalId: null,
    });
  }
  return parsed;
}

export function parseTranscript(text, offerings, existingRecords = []) {
  const tableRecords = parseTableRows(text, offerings, existingRecords);
  if (tableRecords.length) return tableRecords;
  const currentOfferingTerm = String(offerings.find((item) => item.semester)?.semester ?? '');
  const catalog = new Map();
  for (const offering of offerings) {
    const base = baseCourseCode(offering.courseCode);
    if (!catalog.has(base)) catalog.set(base, []);
    catalog.get(base).push(offering);
  }
  const names = [...catalog.entries()].map(([code, matches]) => ({
    code, name: [...new Set(matches.map((item) => item.courseNameZh))].find(Boolean) ?? '', matches,
  })).filter((item) => item.name);
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const blocks = [];
  let active = null;
  for (const line of lines) {
    const match = line.match(courseCodePattern);
    const nameHits = match ? [] : names.filter((item) => line.includes(item.name));
    const longest = nameHits.length ? Math.max(...nameHits.map((item) => item.name.length)) : 0;
    const bestHits = nameHits.filter((item) => item.name.length === longest);
    const uniqueCodes = [...new Set(bestHits.map((item) => item.code))];
    const uniqueName = !match && uniqueCodes.length === 1 ? bestHits.find((item) => item.code === uniqueCodes[0]) : null;
    const ambiguousName = !match && uniqueCodes.length > 1;
    if (match || uniqueName || ambiguousName) {
      if (active) blocks.push(active);
      active = {
        text: line, courseCode: match ? match[0].toUpperCase() : uniqueName?.code ?? '',
        matchedName: uniqueName?.name ?? '', matchType: match ? 'code' : uniqueName ? 'name' : 'ambiguous-name',
      };
    } else if (active) active.text += ` ${line}`;
  }
  if (active) blocks.push(active);
  const existing = new Set(existingRecords.filter((record) => record.confirmed).map((record) => `${baseCourseCode(record.courseCode)}:${record.term}`));
  const seen = new Set();
  return blocks.map((block, index) => {
    const code = block.courseCode;
    const base = baseCourseCode(code);
    const matches = catalog.get(base) ?? [];
    const exactMatches = matches.filter((item) => item.courseCode.toUpperCase() === code);
    const uniqueNames = [...new Set(matches.map((item) => item.courseNameZh))];
    const knownName = block.matchedName || (uniqueNames.length === 1 ? uniqueNames[0] : '');
    const knownCredits = [...new Set(matches.map((item) => item.credits).filter(Number.isFinite))];
    const term = normalizeTerm(block.text);
    const tabularNumbers = block.text.split('\t').map((cell) => cell.trim())
      .filter((cell) => /^\d{1,3}(?:\.\d+)?$/.test(cell) && cell !== term);
    const labeledCredits = block.text.match(/(\d+(?:\.\d+)?)\s*(?:學分|credits?)/i)?.[1];
    const tabularCredits = tabularNumbers.length >= 2 ? tabularNumbers[0]
      : tabularNumbers.length === 1 && knownCredits.length === 1 && Number(tabularNumbers[0]) === knownCredits[0] ? tabularNumbers[0] : '';
    const creditText = labeledCredits ?? (tabularCredits || undefined);
    const scoreMatch = block.text.match(/(?:成績|分數)\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)/);
    const tabularScore = tabularNumbers.length >= 2 ? tabularNumbers[1]
      : tabularNumbers.length === 1 && !tabularCredits && Number(tabularNumbers[0]) > 30 ? tabularNumbers[0] : '';
    const score = scoreMatch ? Number(scoreMatch[1]) : tabularScore !== '' && Number(tabularScore) <= 100 ? Number(tabularScore) : '';
    const rest = block.text.replace(courseCodePattern, ' ').replace(/\b11[2-5][12]\b|\b11[2-5][-年]?[12](?:學期)?\b/g, ' ')
      .replace(/\d+(?:\.\d+)?\s*(?:學分|credits?)/ig, ' ').replace(/已完成|已修畢|通過|及格|修習中|進行中|已選上|已選課|待確認/g, ' ')
      .replace(/(?:成績|分數)\s*[:：]?\s*\d{1,3}(?:\.\d+)?/g, ' ')
      .replace(/[\t,，|;；:：]/g, ' ').replace(/\s+/g, ' ').trim();
    const name = knownName || rest.replace(/^\d+(?:\.\d+)?\s+/, '').slice(0, 80);
    const duplicateKey = `${base}:${term}`;
    const duplicate = seen.has(duplicateKey) || existing.has(duplicateKey);
    if (base && term) seen.add(duplicateKey);
    const confidence = block.matchType === 'ambiguous-name' ? 'low' : block.matchType === 'name' ? 'medium'
      : exactMatches.length === 1 ? 'high' : matches.length ? 'medium' : 'low';
    const parseStatus = duplicate ? '重複課號，請修正'
      : block.matchType === 'ambiguous-name' ? '課名對應不唯一，請補課號'
        : block.matchType === 'name' ? '依唯一課名自動配對'
          : exactMatches.length === 1 ? '課號精確配對'
            : matches.length ? '依課號配對' : term === currentOfferingTerm ? '未在目前開課資料中' : '學期課程資料未收錄';
    return {
      id: `draft-${Date.now()}-${index}-${Math.random().toString(16).slice(2, 6)}`,
      courseCode: code, courseName: name, term,
      credits: creditText ? Number(creditText) : knownCredits.length === 1 ? knownCredits[0] : '', score,
      status: score !== '' ? statusFromScore(score) || '待確認' : inferStatus(block.text),
      parseStatus, confidence, originalId: null,
    };
  }).map((draft, index, all) => {
    if (all.filter((item) => baseCourseCode(item.courseCode) === baseCourseCode(draft.courseCode)).length > 1) {
      draft.parseStatus = '重複課號，請檢查'; draft.confidence = 'low';
    }
    return draft;
  });
}

export function validateRecord(draft, otherRecords = [], otherCandidates = []) {
  const errors = [];
  const code = String(draft.courseCode ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2,4}\d{3,5}(?:-[A-Z0-9*]+)?$/.test(code) || code.length > 16) errors.push('課號格式需修正');
  if (!/^\d{4}$/.test(String(draft.term ?? ''))) errors.push('請補四碼學期');
  if (!String(draft.courseName ?? '').trim() || String(draft.courseName).length > 200) errors.push('請補課名（最多 200 字）');
  if (draft.credits === '' || !Number.isFinite(Number(draft.credits)) || Number(draft.credits) < 0 || Number(draft.credits) > 100) errors.push('請補有效學分（0 至 100）');
  const scorePresent = draft.score !== '' && draft.score !== null && draft.score !== undefined;
  if (scorePresent && !statusFromScore(draft.score)) errors.push('分數需介於 0 至 100');
  if (typeof draft.gradeLabel === 'string' && draft.gradeLabel.length > 60) errors.push('成績說明最多 60 字');
  if (!statusOptions.slice(0, 5).includes(draft.status)) errors.push('請提供修習狀態或有效分數');
  if (draft.status === '待確認' && !scorePresent) errors.push('請提供修習狀態或有效分數');
  if (/未在目前開課資料中/.test(String(draft.parseStatus ?? ''))) errors.push('課號未能配對目前開課資料，請人工核對');
  const base = baseCourseCode(code);
  if (otherRecords.some((record) => baseCourseCode(record.courseCode) === base && String(record.term) === String(draft.term) && record.id !== draft.id && record.id !== draft.originalId)) errors.push('已有相同課號與學期紀錄');
  if (otherCandidates.some((item) => item.id !== draft.id && baseCourseCode(item.courseCode) === base && String(item.term) === String(draft.term))) errors.push('清單中有相同課號與學期');
  return errors;
}

export { statusOptions };
