import { baseCourseCode } from './course-service.js';

const courseCodePattern = /\b[A-Z]{2,4}\d{3,5}(?:-[A-Z0-9*]+)?\b/i;
const statusOptions = ['已完成', '修習中', '已選上', '待確認'];

function normalizeTerm(value = '') {
  const text = String(value);
  const direct = text.match(/\b(11[2-5][12])\b/);
  if (direct) return direct[1];
  const split = text.match(/\b(11[2-5])[-年]?([12])(?:學期)?\b/);
  return split ? `${split[1]}${split[2]}` : '';
}

function inferStatus(text) {
  if (/修習中|進行中/.test(text)) return '修習中';
  if (/已選上|已選課/.test(text)) return '已選上';
  if (/已完成|已修畢|通過|及格|通識/.test(text)) return '已完成';
  return '待確認';
}

export function parseTranscript(text, offerings, existingRecords = []) {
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
  const existing = new Set(existingRecords.filter((record) => record.confirmed).map((record) => baseCourseCode(record.courseCode)));
  const seen = new Set();
  return blocks.map((block, index) => {
    const code = block.courseCode;
    const base = baseCourseCode(code);
    const matches = catalog.get(base) ?? [];
    const exactMatches = matches.filter((item) => item.courseCode.toUpperCase() === code);
    const uniqueNames = [...new Set(matches.map((item) => item.courseNameZh))];
    const knownName = block.matchedName || (uniqueNames.length === 1 ? uniqueNames[0] : '');
    const knownCredits = [...new Set(matches.map((item) => item.credits).filter(Number.isFinite))];
    const creditText = block.text.match(/(\d+(?:\.\d+)?)\s*(?:學分|credits?)/i)?.[1]
      ?? block.text.match(/\t\s*(\d+(?:\.\d+)?)\s*(?:\t|$)/)?.[1];
    const rest = block.text.replace(courseCodePattern, ' ').replace(/\b11[2-5][12]\b|\b11[2-5][-年]?[12](?:學期)?\b/g, ' ')
      .replace(/\d+(?:\.\d+)?\s*(?:學分|credits?)/ig, ' ').replace(/已完成|已修畢|通過|及格|修習中|進行中|已選上|已選課|待確認/g, ' ')
      .replace(/[\t,，|;；:：]/g, ' ').replace(/\s+/g, ' ').trim();
    const name = knownName || rest.replace(/^\d+(?:\.\d+)?\s+/, '').slice(0, 80);
    const duplicate = seen.has(base) || existing.has(base);
    if (base) seen.add(base);
    const confidence = block.matchType === 'ambiguous-name' ? 'low' : block.matchType === 'name' ? 'medium'
      : exactMatches.length === 1 ? 'high' : matches.length ? 'medium' : 'low';
    const parseStatus = duplicate ? '重複課號，請檢查'
      : block.matchType === 'ambiguous-name' ? '課名對應不唯一，請補課號'
        : block.matchType === 'name' ? '唯一課名配對，仍須確認'
          : exactMatches.length === 1 ? '課號精確且唯一，仍須確認'
            : matches.length ? '課號配對，仍須確認' : '未知課號，請修正';
    return {
      id: `draft-${Date.now()}-${index}-${Math.random().toString(16).slice(2, 6)}`,
      courseCode: code, courseName: name, term: normalizeTerm(block.text),
      credits: creditText ? Number(creditText) : knownCredits.length === 1 ? knownCredits[0] : '',
      status: inferStatus(block.text),
      parseStatus, confidence, originalId: null,
    };
  }).map((draft, index, all) => {
    if (all.filter((item) => baseCourseCode(item.courseCode) === baseCourseCode(draft.courseCode)).length > 1) {
      draft.parseStatus = '重複課號，請檢查'; draft.confidence = 'low';
    }
    return draft;
  });
}

export function validateDraft(draft, otherRecords = [], allDrafts = []) {
  const errors = [];
  const code = String(draft.courseCode ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2,4}\d{3,5}(?:-[A-Z0-9*]+)?$/.test(code)) errors.push('課號格式需修正');
  if (!String(draft.courseName ?? '').trim()) errors.push('請補課名');
  if (!/^\d{4}$/.test(String(draft.term ?? ''))) errors.push('請補四碼學期');
  if (draft.credits === '' || !Number.isFinite(Number(draft.credits)) || Number(draft.credits) < 0) errors.push('請補有效學分');
  if (!statusOptions.slice(0, 3).includes(draft.status)) errors.push('請選修習狀態');
  const base = baseCourseCode(code);
  if (otherRecords.some((record) => record.confirmed && baseCourseCode(record.courseCode) === base && record.id !== draft.originalId)) errors.push('已有相同課號紀錄');
  if (allDrafts.some((item) => item.id !== draft.id && baseCourseCode(item.courseCode) === base)) errors.push('待確認清單有重複課號');
  if (draft.parseStatus?.startsWith('未知課號')) errors.push('請先修正至可確認的課號');
  return errors;
}

export { statusOptions };
