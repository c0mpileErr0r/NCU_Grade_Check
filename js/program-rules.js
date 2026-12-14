const catalogSources = {
  minor: { file: './Minor/minors.json', items: 'minors', name: (item) => item.name, textFile: (item) => [item.requirementsTextFile] },
  credit: { file: './Credit_Program/programs.json', items: 'programs', name: (item) => item.name, textFile: (item) => [item.selectionRulesTextFile, item.selectionRulesFile?.replace(/\.pdf$/i, '.txt')] },
  micro: { file: './Micro_Program/programs.json', items: 'programs', name: (item) => item.name, textFile: (item) => [item.coursePlanTextFile] },
  expertise: { file: './Fields_of_Specialty/fields.json', items: 'fields', name: (item) => item.nameZh, textFile: (item) => [item.selectionRulesOrganizedTextFile, item.selectionRulesTextFile] },
};

const normalizeName = (value = '') => String(value).normalize('NFKC').replace(/[「」『』“”"\s]/g, '').trim();
const normalizeCourseCode = (value = '') => String(value).toUpperCase().replace(/\s+/g, '').split('-')[0];
const courseCodePattern = /\b([A-Z]{2,4}\s*\d{3,5})\b/g;

function chineseNumber(value) {
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (value === '十') return 10;
  if (value.includes('十')) {
    const [tens, ones = ''] = value.split('十');
    return (tens ? digits[tens] : 1) * 10 + (ones ? digits[ones] ?? 0 : 0);
  }
  return [...value].reduce((result, digit) => result * 10 + (digits[digit] ?? 0), 0) || null;
}

function extractTargetCredits(text) {
  const normalized = text.normalize('NFKC').replace(/[\t\r]+/g, ' ');
  const candidates = [];
  const pattern = /(?:最低|至少|應修畢|應修習|修得|修讀|須修習|需修習)[^\n。；]{0,70}?([零〇一二兩三四五六七八九十百\d]+)\s*(?:\(含\)\s*)?(?:學分|學分以上)/g;
  for (const match of normalized.matchAll(pattern)) {
    const value = chineseNumber(match[1]);
    if (value > 0 && value <= 200) candidates.push(value);
  }
  const unique = [...new Set(candidates)];
  return { targetCredits: unique.length ? Math.max(...unique) : 0, candidates: unique };
}

function parseCourseRows(text, groupByCategory = false) {
  const lines = text.normalize('NFKC').split(/\r?\n/);
  const rows = [];
  const categories = ['基礎課程', '核心課程', '實作課程', '總整課程'];
  const selectionLabels = new Map();
  let activeCategory = '';
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const category = categories.find((name) => line.includes(name));
    if (category) activeCategory = category;
    const selection = line.match(/([一二三四五六七八九\d]+\s*選\s*一)/);
    if (selection && activeCategory) selectionLabels.set(activeCategory, selection[1].replace(/\s+/g, ''));
    const matches = [...line.matchAll(courseCodePattern)];
    if (!matches.length) continue;
    const codes = [...new Set(matches.map((match) => normalizeCourseCode(match[1])))];
    const last = matches.at(-1);
    const afterCodes = line.slice(last.index + last[0].length);
    const creditMatch = afterCodes.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(?:學分)?(?:\s|$|[()（）])/);
    const expectedCredits = creditMatch ? Number(creditMatch[1]) : 0;
    const courseName = line.replace(new RegExp(courseCodePattern.source, 'g'), ' ')
      .replace(/\(?[一二三四五六七八九\d]+\s*選\s*一\)?/g, ' ')
      .replace(/(?:必選|必修|選修|至少一門|至少選修一門|學分|課程規劃|課程名稱|課號|類別)/g, ' ')
      .replace(/\b\d+(?:\.\d+)?\b/g, ' ')
      .replace(/[\s\t]+/g, ' ')
      .trim();
    rows.push({ codes, expectedCredits, courseName, category: groupByCategory ? activeCategory : '' });
  }
  if (groupByCategory) for (const row of rows) {
    row.groupName = row.category
      ? `${row.category}${selectionLabels.has(row.category) ? `(${selectionLabels.get(row.category)})` : '(至少一門)'}`
      : '';
  }
  return rows;
}

function programSection(text, program) {
  const sectionTerms = [
    '人工智慧探索應用',
    '人工智慧工業應用',
    '人工智慧自然語言技術',
    '人工智慧視覺技術',
    '人工智慧資訊安全技術',
  ];
  let selected = normalizeName(program.name).replace(/學分學程$/, '');
  if (selected.includes('人工智慧視覺技術應用')) selected = '人工智慧視覺技術';
  const selectedTerm = sectionTerms.find((term) => selected.includes(term));
  if (!selectedTerm || !text.includes('TAICA')) return { text, scoped: false };

  const compact = [];
  const sourceOffsets = [];
  for (let offset = 0; offset < text.length; offset += 1) {
    if (/\s/.test(text[offset])) continue;
    compact.push(text[offset]);
    sourceOffsets.push(offset);
  }
  const searchable = compact.join('');
  const startIndex = searchable.lastIndexOf(selectedTerm);
  if (startIndex < 0) return { text, scoped: false };
  const nextStarts = sectionTerms.filter((term) => term !== selectedTerm)
    .map((term) => searchable.indexOf(term, startIndex + selectedTerm.length))
    .filter((index) => index >= 0);
  const endIndex = nextStarts.length ? Math.min(...nextStarts) : searchable.length;
  return {
    text: text.slice(sourceOffsets[startIndex], endIndex < sourceOffsets.length ? sourceOffsets[endIndex] : text.length),
    scoped: true,
  };
}

async function fetchText(baseFolder, fileNames) {
  const candidates = [];
  for (const fileName of fileNames.filter(Boolean)) {
    const normalized = String(fileName).replace(/\\/g, '/').replace(/^\.\//, '');
    candidates.push(`${baseFolder}/${normalized}`);
    candidates.push(`${baseFolder}/${normalized.split('/').at(-1)}`);
  }
  for (const path of [...new Set(candidates)]) {
    const response = await fetch(path, { cache: 'no-store' });
    if (response.ok) return { text: await response.text(), path };
  }
  throw new Error('找不到此學程的規定文字檔。');
}

function matchRecords(rows, records) {
  const completedByCode = new Map();
  const inProgressByCode = new Map();
  for (const record of records) {
    if (!record.confirmed || !['已完成', '修習中', '已選上'].includes(record.status)) continue;
    const code = normalizeCourseCode(record.courseCode);
    if (!code) continue;
    const target = record.status === '已完成' ? completedByCode : inProgressByCode;
    if (!target.has(code)) target.set(code, record);
  }

  const usedCodes = new Set();
  const matchedCourses = [];
  const satisfiedCategories = new Set();
  let completedCredits = 0;
  let inProgressCredits = 0;
  for (const row of rows) {
    let matches = row.codes.filter((code) => completedByCode.has(code) && !usedCodes.has(code))
      .map((code) => ({ code, record: completedByCode.get(code), status: '已完成' }));
    if (!matches.length) matches = row.codes.filter((code) => inProgressByCode.has(code) && !usedCodes.has(code))
      .map((code) => ({ code, record: inProgressByCode.get(code), status: '修習中' }));
    if (!matches.length) continue;
    if (row.category) satisfiedCategories.add(row.category);
    for (const match of matches) usedCodes.add(match.code);
    const matchedCredits = matches.reduce((sum, match) => sum + Number(match.record.credits || 0), 0);
    const rowCredits = row.expectedCredits > 0 ? Math.min(matchedCredits, row.expectedCredits) : matchedCredits;
    if (matches[0].status === '已完成') completedCredits += rowCredits;
    else inProgressCredits += rowCredits;
    for (const match of matches) matchedCourses.push({
      code: match.code,
      name: match.record.courseName || match.code,
      credits: Number(match.record.credits || 0),
      status: match.status,
    });
  }
  const remainingGroups = new Map();
  for (const row of rows) {
    if (row.category && satisfiedCategories.has(row.category)) continue;
    const missingCourses = row.codes.filter((code) => !completedByCode.has(code) && !inProgressByCode.has(code))
      .map((code) => ({ code, name: row.courseName || code, credits: row.expectedCredits }));
    if (!missingCourses.length) continue;
    const key = row.category || 'other';
    if (!remainingGroups.has(key)) remainingGroups.set(key, {
      name: row.groupName || '尚未修習的可認列課程',
      courses: [],
    });
    const group = remainingGroups.get(key);
    for (const course of missingCourses) if (!group.courses.some((existing) => existing.code === course.code)) group.courses.push(course);
  }
  const remainingCourseGroups = [...remainingGroups.values()];
  return { completedCredits, inProgressCredits, matchedCourses, remainingCourseGroups };
}

function programSpecialTargets(text, matchedCourses) {
  if (!text.includes('TAICA')) return [];
  const allianceMinimum = text.match(/修習至少\s*(\d+)\s*學分\s*TAICA/i);
  if (!allianceMinimum) return [];
  const target = Number(allianceMinimum[1]);
  return [{
    label: 'TAICA 聯盟課程（TC 課號）',
    requiredCredits: target,
    completedCredits: matchedCourses.filter((course) => course.status === '已完成' && course.code.startsWith('TC')).reduce((sum, course) => sum + course.credits, 0),
    inProgressCredits: matchedCourses.filter((course) => course.status === '修習中' && course.code.startsWith('TC')).reduce((sum, course) => sum + course.credits, 0),
  }];
}

export async function loadAppliedProgramProgress(programs = [], records = []) {
  if (!programs.length) return [];
  const catalogs = new Map();
  await Promise.all([...new Set(programs.map((program) => program.type))].map(async (type) => {
    const source = catalogSources[type];
    if (!source) return;
    try {
      const response = await fetch(source.file, { cache: 'no-store' });
      if (response.ok) catalogs.set(type, { source, data: await response.json() });
    } catch { /* Each program below will show its own unavailable state. */ }
  }));

  return Promise.all(programs.map(async (program) => {
    const catalog = catalogs.get(program.type);
    const result = { type: program.type, programName: program.name, availableCourses: 0, targetCredits: 0, completedCredits: 0, inProgressCredits: 0, matchedCourses: [], remainingCourseGroups: [], sourcePath: '', needsReview: true, message: '' };
    if (!catalog) { result.message = '學程索引無法載入。'; return result; }
    const { source, data } = catalog;
    const entry = (data[source.items] ?? []).find((item) => normalizeName(source.name(item)) === normalizeName(program.name));
    if (!entry) { result.message = '個人資料中的學程名稱與資料索引不符。'; return result; }
    try {
      const fetched = await fetchText(program.type === 'minor' ? 'Minor' : program.type === 'credit' ? 'Credit_Program' : program.type === 'micro' ? 'Micro_Program' : 'Fields_of_Specialty', source.textFile(entry));
      const scoped = program.type === 'credit' && /115_72-75/i.test(fetched.path)
        ? programSection(fetched.text, program)
        : { text: fetched.text, scoped: false };
      const rows = parseCourseRows(scoped.text, ['micro', 'expertise'].includes(program.type));
      const target = extractTargetCredits(fetched.text);
      const progress = matchRecords(rows, records);
      const isTaica = /115_72-75/i.test(fetched.path);
      const specialTargets = programSpecialTargets(fetched.text, progress.matchedCourses);
      const needsReview = !target.targetCredits || (target.candidates.length > 1 && !isTaica) || (isTaica && !scoped.scoped);
      Object.assign(result, {
        availableCourses: new Set(rows.flatMap((row) => row.codes)).size,
        targetCredits: target.targetCredits,
        targetCreditCandidates: target.candidates,
        completedCredits: progress.completedCredits,
        inProgressCredits: progress.inProgressCredits,
        matchedCourses: progress.matchedCourses,
        remainingCourseGroups: progress.remainingCourseGroups,
        specialTargets,
        sourcePath: fetched.path,
        needsReview,
        message: !target.targetCredits ? '已比對規定中的課號；規定文字未能辨識最低學分。'
          : isTaica && scoped.scoped ? '每學群至多認列一門等條件仍需核對。'
            : target.candidates.length > 1 ? '文件含多個學分門檻，請核對適用條件。'
              : (isTaica && !scoped.scoped) ? '共用規定中的學程課群未能辨識，請人工核對。' : '',
      });
      return result;
    } catch (error) {
      result.message = error.message || '學程規定無法載入。';
      return result;
    }
  }));
}
