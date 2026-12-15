import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { formatMeetingTime, generateSchedules, offeringsForRequiredCourse } from '../js/planner.js';
import { explainExclusion, isPlannerEligible, loadCourseData } from '../js/course-service.js';
import { parseTranscript, statusFromScore, validateRecord } from '../js/records.js';
import { evaluateProgress, loadApplicableRules, requiredCoursesForTerm } from '../js/rule-service.js';
import { demoRepository, shouldSyncLocalRecordBook } from '../js/data-store.js';
import { buildDepartmentOptions, cleanDepartmentName, parseDepartmentSelection, requiresClassSection, standardizeDepartmentSuffix } from '../js/profile-options.js';

const openCourse = (courseCode, weekday, periods, credits = 3, sourcePrefix = 'CS') => ({
  id: courseCode, semester: '1152', sourceFile: 'test.txt', sourcePrefix, sourceUrl: '', sourceRowId: courseCode,
  courseCode, courseNameZh: `課程${courseCode}`, credits, meetingSlots: [{ weekday, periods, room: 'TEST' }],
  offeringStatus: '開放初選', distributionStatus: '未標示限制', timeStatus: '可解析', retrievedAt: '2026-12-02',
});

test('course import keeps source statuses and applies the assumed-open preview state', async () => {
  const data = JSON.parse(await readFile(new URL('../data/1152/offerings.json', import.meta.url), 'utf8'));
  assert.equal(data.files.length, 100);
  assert.equal(data.retrievedAt, '2026-12-07');
  assert.equal(data.declaredTotal, 843);
  assert.equal(data.offerings.length, 843);
  assert.equal(data.mockAssumptions.initialSelectionStatus, '全部暫視為開放');
  assert.equal(data.offerings.filter((course) => course.offeringStatus === '開放初選').length, 843);
  assert.equal(data.offerings.filter((course) => course.sourceOfferingStatus === '不開放初選').length, 843);
  assert.ok(data.offerings.filter((course) => course.timeStatus === '可解析').length > 800);
  assert.equal(explainExclusion(data.offerings[0]).includes('不開放初選'), false);
  assert.ok(data.offerings.filter(isPlannerEligible).length > 0);
});

test('course data load reports missing/network failures and recovers on retry', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    await assert.rejects(loadCourseData(), /課程資料載入失敗（404）/);

    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(loadCourseData(), /Failed to fetch/);

    const expected = JSON.parse(await readFile(new URL('../data/1152/offerings.json', import.meta.url), 'utf8'));
    globalThis.fetch = async () => ({ ok: true, json: async () => expected });
    const recovered = await loadCourseData();
    assert.equal(recovered.semester, '1152');
    assert.equal(recovered.offerings.length, 843);
    assert.equal(recovered.retrievedAt, '2026-12-07');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('planner enforces time conflicts, avoided slots, fixed courses, and credit limit', () => {
  const courses = [
    openCourse('CS1001-A', 1, ['1', '2'], 3),
    openCourse('CS1002-A', 1, ['2', '3'], 3),
    openCourse('CS1003-A', 2, ['1', '2'], 4),
    openCourse('CS1004-A', 3, ['4'], 3),
  ];
  const result = generateSchedules({ offerings: courses, creditLimit: 9, avoidSlots: ['3:4'], requiredCourseCodes: ['CS1001'], maxResults: 5 });
  assert.ok(result.plans.length > 0);
  assert.ok(result.plans.length <= 5);
  for (const plan of result.plans) {
    assert.ok(plan.credits <= 9);
    assert.ok(!plan.courses.some((course) => course.courseCode === 'CS1004-A'));
    const codes = plan.courses.map((course) => course.courseCode);
    assert.ok(!(codes.includes('CS1001-A') && codes.includes('CS1002-A')));
  }
  assert.equal(result.plans[0].requiredCovered, 1);
  assert.deepEqual(result.plans.map((plan) => plan.requiredCovered), [...result.plans.map((plan) => plan.requiredCovered)].sort((a, b) => b - a));
  assert.equal(generateSchedules({ offerings: courses, fixedCourses: [openCourse('CSFIX-A', 1, ['1', '2'], 18)], creditLimit: 12 }).plans.length, 0);
});

test('planner allows at most one course offered by the Office of Physical Education', () => {
  const physicalEducationCourse = (courseCode, weekday) => ({
    ...openCourse(courseCode, weekday, ['1'], 0, 'PE'),
    sourceUnit: '體育室',
  });
  const peA = physicalEducationCourse('PE1001-A', 1);
  const peB = physicalEducationCourse('PE1002-A', 2);
  const other = openCourse('CS1001-A', 3, ['2'], 3);
  const offerings = [peA, peB, other];
  const countPhysicalEducationCourses = (plan) => plan.courses.filter((course) => course.sourceUnit === '體育室').length;

  const result = generateSchedules({ offerings, creditLimit: 9, maxResults: 20 });
  assert.ok(result.plans.length > 0);
  assert.ok(result.plans.every((plan) => countPhysicalEducationCourses(plan) <= 1));

  const withFixedPhysicalEducation = generateSchedules({ offerings, fixedCourses: [peA], creditLimit: 9, maxResults: 20 });
  assert.ok(withFixedPhysicalEducation.plans.length > 0);
  assert.ok(withFixedPhysicalEducation.plans.every((plan) => countPhysicalEducationCourses(plan) === 1));

  const tooManyFixed = generateSchedules({ offerings, fixedCourses: [peA, peB], creditLimit: 9 });
  assert.equal(tooManyFixed.plans.length, 0);
  assert.ok(tooManyFixed.warnings.some((warning) => warning.includes('體育室課程每學期只能修一門')));
});

test('planner excludes weekend offerings and required-course weekend sections', () => {
  const weekday = openCourse('CS2001-A', 1, ['1'], 3);
  const saturday = openCourse('CS2002-A', 6, ['2'], 3);
  const multiDay = openCourse('CS2003-A', 3, ['3'], 3);
  multiDay.meetingSlots.push({ weekday: 7, periods: ['4'], room: 'TEST' });

  const result = generateSchedules({ offerings: [weekday, saturday, multiDay], creditLimit: 9 });
  assert.ok(result.plans.length > 0);
  assert.ok(result.plans.every((plan) => plan.courses.every((course) => course.meetingSlots.every((meeting) => meeting.weekday <= 5))));
  assert.ok(result.excluded.find(({ course }) => course.courseCode === 'CS2002-A').reasons.includes('週末課程不納入排課'));
  assert.ok(result.excluded.find(({ course }) => course.courseCode === 'CS2003-A').reasons.includes('週末課程不納入排課'));
  assert.deepEqual(offeringsForRequiredCourse('CS2002', [saturday], '').map((course) => course.courseCode), []);
});

test('required course meeting times follow the profile A/B section', async () => {
  const data = JSON.parse(await readFile(new URL('../data/1152/offerings.json', import.meta.url), 'utf8'));
  const bCourse = offeringsForRequiredCourse('BA2014', data.offerings, 'B');
  assert.deepEqual(bCourse.map((course) => course.courseCode), ['BA2014-B']);
  assert.deepEqual(offeringsForRequiredCourse('BA2014', data.offerings, 'A').map((course) => course.courseCode), ['BA2014-A']);
  assert.deepEqual(offeringsForRequiredCourse('MT2042', data.offerings, 'B').map((course) => course.courseCode), ['MT2042-B']);
  assert.deepEqual(offeringsForRequiredCourse('BA3004', data.offerings, 'B').map((course) => course.courseCode), ['BA3004-*']);
  assert.equal(formatMeetingTime(bCourse[0]), '週四第6、7、8節');
  assert.equal(formatMeetingTime({ timeStatus: '待確認', meetingSlots: [] }), '上課時間待確認');
});

test('transcript parsing extracts records and applies the configured score threshold', () => {
  const offerings = [openCourse('CS1001-A', 1, ['1'], 3)];
  offerings[0].courseNameZh = '程式設計';
  const [draft] = parseTranscript('CS1001-A\t程式設計\t1142\t3 學分\t已完成', offerings, []);
  assert.equal(draft.courseName, '程式設計');
  assert.equal(draft.term, '1142');
  assert.equal(draft.credits, 3);
  assert.equal(draft.status, '已完成');
  assert.equal(draft.confidence, 'high');
  assert.equal(validateRecord(draft, [], []).length, 0);
  assert.equal(Object.hasOwn(draft, 'confirmed'), false);
  const [nameOnly] = parseTranscript('程式設計 1142 3 學分 已完成', offerings, []);
  assert.equal(nameOnly.courseCode, 'CS1001');
  assert.equal(nameOnly.parseStatus, '依唯一課名自動配對');
  assert.equal(nameOnly.confidence, 'medium');
  const [scored] = parseTranscript('CS1001-A\t程式設計\t1142\t3 學分\t成績：60', offerings, []);
  assert.equal(scored.score, 60);
  assert.equal(scored.status, '已完成');
  const [tabularScore] = parseTranscript('CS1001-A\t程式設計\t1142\t3\t59', offerings, []);
  assert.equal(tabularScore.score, 59);
  assert.equal(tabularScore.status, '未通過');
  assert.equal(statusFromScore(59), '未通過');
  assert.equal(statusFromScore(60), '已完成');
});

test('markdown transcript tables retain semester, class, credits, and special grades', () => {
  const source = `| 第115學年度第1學期 (115年9月至116年1月) | | | | | | | | |
| 課號 | 班別 | 課名 | 課程屬性 | 學制屬性 | 學分數 | 成績 | T分數 | 備註 |
| BA2000 | B | 財務管理<br>Financial Management | 必修 | 學士班 | 3 | **未到** | **未到** | - |
| 第114學年度第2學期 (115年2月至115年6月) | | | | | | | | |
| 課號 | 班別 | 課名 | 課程屬性 | 學制屬性 | 學分數 | 成績 | T分數 | 備註 |
| BA1003 | B | 管理學<br>Management | 必修 | 學士班 | 3 | 84.00 | 52.05 | - |
| CL0151 | | 國文（Ａ）經典閱讀<br>Chinese（A） | 必修 | 學士班 | 3 | **停修** | **停修** | - |
| SC0004 | V | 服務學習課程<br>Student Service-Learning | 勞動服務 | 學士班 | 0 | **勞動服務通過** | **勞動服務通過** | - |`;
  const records = parseTranscript(source, [openCourse('BA1003-A', 1, ['1'])], []);
  assert.equal(records.length, 4);
  assert.equal(records[0].courseCode, 'BA2000-B');
  assert.equal(records[0].courseName, '財務管理');
  assert.equal(records[0].term, '1151');
  assert.equal(records[0].credits, 3);
  assert.equal(records[0].status, '修習中');
  assert.equal(records[1].courseCode, 'BA1003-B');
  assert.equal(records[1].term, '1142');
  assert.equal(records[1].score, 84);
  assert.equal(records[1].status, '已完成');
  assert.equal(records[2].status, '停修');
  assert.equal(records[3].credits, 0);
  assert.equal(records[3].status, '已完成');
  assert.equal(records[3].gradeLabel, '勞動服務通過');
});

test('plain transcript TSV handles wrapped course names, line separators, and multiple semesters', () => {
  const source = `第115學年度第1學期 (115年9月至116年1月)\\
課號\t班別\t課名\t課程屬性\t學制屬性\t學分數\t成績\tT分數\t備註\\
BA2000\tB\t財務管理\\
Financial Management\t必修\t學士班\t3\t未到\t未到\t-\\
BA2030\tA\t行銷管理\\
Marketing Management\t必修\t學士班\t3\t停修\t停修\t-\\
GS4406\t\t認識大氣\\
Understanding Atmosphere\t通識\t學士班\t2\t未到\t未到\t-\\
第114學年度第2學期 (115年2月至115年6月)\\
課號\t班別\t課名\t課程屬性\t學制屬性\t學分數\t成績\tT分數\t備註\\
BA1003\tB\t管理學\\
Management\t必修\t學士班\t3\t84.00\t52.05\t-\\
CL0151\t\t國文（Ａ）經典閱讀：老莊思想選讀\\
Chinese（A）: Readings in Daoist Philosophy\t必修\t學士班\t3\t停修\t停修\t-\\
第114學年度第1學期 (114年9月至115年1月)\\
課號\t班別\t課名\t課程屬性\t學制屬性\t學分數\t成績\tT分數\t備註\\
MT1031\tA\t會計學\\
Accounting\t必修\t學士班\t3\t62.00\t38.04\t-\\
SC0003\tV\t服務學習課程\\
Student Service-Learning\t勞動服務\t學士班\t0\t勞動服務通過\t勞動服務通過\t-`;
  const records = parseTranscript(source, [], []);
  assert.equal(records.length, 7);
  assert.deepEqual(records.map((record) => record.term), ['1151', '1151', '1151', '1142', '1142', '1141', '1141']);
  assert.deepEqual(records.map((record) => record.courseCode), ['BA2000-B', 'BA2030-A', 'GS4406', 'BA1003-B', 'CL0151', 'MT1031-A', 'SC0003-V']);
  assert.deepEqual(records.map((record) => record.courseName), ['財務管理', '行銷管理', '認識大氣', '管理學', '國文（Ａ）經典閱讀：老莊思想選讀', '會計學', '服務學習課程']);
  assert.deepEqual(records.map((record) => record.credits), [3, 3, 2, 3, 3, 3, 0]);
  assert.deepEqual(records.map((record) => record.status), ['修習中', '停修', '修習中', '已完成', '停修', '已完成', '已完成']);
  assert.equal(records[3].score, 84);
  assert.equal(records[5].score, 62);
  assert.equal(records[6].gradeLabel, '勞動服務通過');
});

test('manual records need required fields and duplicate course attempts are flagged', () => {
  const offerings = [openCourse('CS1001-A', 1, ['1'], 3)];
  const [unknown] = parseTranscript('ZZ9999\t未知課程\t1142\t3 學分\t已完成', offerings, []);
  assert.equal(unknown.parseStatus, '學期課程資料未收錄');
  assert.equal(validateRecord(unknown, [], []).length, 0);
  const missingStatus = { ...unknown, id: 'missing-status', status: '待確認' };
  assert.ok(validateRecord(missingStatus, [], []).some((error) => error.includes('修習狀態或有效分數')));
  const [known] = parseTranscript('CS1001-A\t程式\t1142\t3 學分\t已完成', offerings, []);
  const duplicate = { ...known, id: 'second' };
  assert.ok(validateRecord(known, [], [known, duplicate]).some((error) => error.includes('相同課號')));
});

test('record edits enforce field limits, score range, status, and duplicate course-term keys', () => {
  const valid = {
    id: 'edit-me', courseCode: 'CS1001-A', courseName: '程式設計', term: '1152',
    credits: 3, score: 84, status: '已完成', confirmed: true,
  };
  assert.deepEqual(validateRecord(valid, [], []), []);
  assert.ok(validateRecord({ ...valid, courseName: ' ' }, [], []).some((error) => error.includes('課名')));
  assert.ok(validateRecord({ ...valid, courseCode: `CS${'1'.repeat(20)}` }, [], []).some((error) => error.includes('課號')));
  assert.ok(validateRecord({ ...valid, credits: 101 }, [], []).some((error) => error.includes('學分')));
  assert.ok(validateRecord({ ...valid, score: 101 }, [], []).some((error) => error.includes('分數')));
  assert.ok(validateRecord({ ...valid, status: '待確認', score: '' }, [], []).some((error) => error.includes('修習狀態')));
  assert.ok(validateRecord(valid, [{ ...valid, id: 'another' }], []).some((error) => error.includes('已有相同課號與學期')));
  assert.ok(validateRecord(valid, [], [{ ...valid, id: 'preview-copy' }]).some((error) => error.includes('清單中有相同課號與學期')));
});

test('unknown course codes from the current-term transcript table are held for manual review', () => {
  const offerings = [openCourse('CS1001-A', 1, ['1'], 3)];
  const source = `| 第115學年度第2學期 | | | | | | |\n| 課號 | 班別 | 課名 | 課程屬性 | 學分數 | 成績 | 備註 |\n| ZZZ999 | | 虛構課程 | 選修 | 3 | 85 | - |`;
  const [unknown] = parseTranscript(source, offerings, []);
  assert.equal(unknown.courseCode, 'ZZZ999');
  assert.match(unknown.parseStatus, /未在目前開課資料中/);
  assert.ok(validateRecord(unknown, [], []).some((error) => error.includes('課號未能配對')));
});

test('audit counts only confirmed completed credits and keeps ongoing work incomplete', () => {
  const ruleState = { status: 'ready', message: '已載入', rule: {
    source: { originalFile: 'TEST.json' }, program: { title: '測試規則' },
    creditSummary: { minimumGraduationCredits: 6 }, commonRequirements: [], graduationConditions: [],
    collegeRequiredCourses: [{ name: '院必修', credits: 3, components: [{ courseCode: 'CS1001' }] }],
    departmentRequiredCourses: [{ name: '系必修', credits: 3, courseCode: 'CS1002' }],
  } };
  const records = [
    { courseCode: 'CS1001-A', credits: 3, status: '已完成', confirmed: true },
    { courseCode: 'CS1002-A', credits: 3, status: '修習中', confirmed: true },
    { courseCode: 'CS1003-A', credits: 3, status: '已完成', confirmed: false },
  ];
  const evaluation = evaluateProgress({ appliedPrograms: [] }, records, ruleState);
  assert.equal(evaluation.completedCredits, 3);
  assert.equal(evaluation.inProgressCredits, 3);
  assert.equal(evaluation.requirements.find((item) => item.name === '院必修').status, '已完成');
  assert.equal(evaluation.requirements.find((item) => item.name === '系必修').status, '修習中');
  assert.equal(evaluation.status, '尚有未完成項目');
});

test('mock storage isolates users and removes profile, records, and planner preferences together', async () => {
  const values = new Map();
  globalThis.localStorage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
  await demoRepository.saveProfile('test-a', { departmentId: 'BA', entryYear: 114 });
  await demoRepository.saveRecords('test-a', [{ id: 'record-a', courseCode: 'BA1003', confirmed: true }]);
  await demoRepository.savePlannerPreferences('test-a', '1152', { creditLimit: 18, avoidSlots: [] });
  assert.equal((await demoRepository.load('test-b')).records.length, 0);
  assert.equal((await demoRepository.load('test-a')).profile.entryYear, 114);
  await demoRepository.deletePersonalData('test-a');
  const deleted = await demoRepository.load('test-a');
  assert.equal(deleted.profile, null);
  assert.deepEqual(deleted.records, []);
  assert.deepEqual(deleted.plannerPreferences, {});
  delete globalThis.localStorage;
});

test('personal data deletion clears local data immediately and records offline cloud retry', async () => {
  const values = new Map();
  const oldLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const oldFirebaseConfig = Object.getOwnPropertyDescriptor(globalThis, 'NCU_FIREBASE_CONFIG');
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  } });
  Object.defineProperty(globalThis, 'NCU_FIREBASE_CONFIG', { configurable: true, value: { apiKey: 'test', authDomain: 'test', projectId: 'test', appId: 'test' } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
  try {
    await demoRepository.saveProfile('offline-delete', { departmentId: 'BA', entryYear: 114 });
    await demoRepository.saveRecords('offline-delete', [{ id: 'record-a', courseCode: 'BA1003', confirmed: true }]);
    const result = await demoRepository.deletePersonalData('offline-delete');
    assert.equal(result.cloudDeleted, false);
    assert.match(result.cloudError, /離線.*刪除待確認/);
    assert.equal(values.has('ncu-audit-demo-v1:offline-delete'), false);
    assert.equal(values.has('ncu-audit-demo-v1:delete-pending:offline-delete'), true);
  } finally {
    values.clear();
    if (oldLocalStorage) Object.defineProperty(globalThis, 'localStorage', oldLocalStorage); else delete globalThis.localStorage;
    if (oldFirebaseConfig) Object.defineProperty(globalThis, 'NCU_FIREBASE_CONFIG', oldFirebaseConfig); else delete globalThis.NCU_FIREBASE_CONFIG;
    if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator); else delete globalThis.navigator;
  }
});

test('pending local record changes sync only when newer than existing cloud records', () => {
  const local = { cloudSyncPending: true, recordBook: { updatedAt: '2026-12-15T00:00:02.000Z' } };
  const newerCloud = { book: { updatedAt: '2026-12-15T00:00:01.000Z' } };
  const olderCloud = { book: { updatedAt: '2026-12-15T00:00:03.000Z' } };
  assert.equal(shouldSyncLocalRecordBook(local, newerCloud, true), true);
  assert.equal(shouldSyncLocalRecordBook(local, olderCloud, true), false);
  assert.equal(shouldSyncLocalRecordBook(local, {}, false), true);
  assert.equal(shouldSyncLocalRecordBook({ ...local, cloudSyncPending: false }, {}, false), false);
  assert.equal(shouldSyncLocalRecordBook({ cloudSyncPending: true }, {}, false), false);
});

test('rule lookup never falls back to another admission year and loads the exact matched rule', async () => {
  const index = [{ entryYear: 114, departmentId: 'BA', departmentName: '企業管理學系', programType: 'department', file: 'Major/114/BA_114.json' }];
  const before = globalThis.fetch;
  let requested = '';
  globalThis.fetch = async (url) => {
    requested = String(url);
    return { ok: true, json: async () => JSON.parse(await readFile(new URL('../Major/114/BA_114.json', import.meta.url), 'utf8')) };
  };
  try {
    const absent = await loadApplicableRules({ departmentId: 'BA', entryYear: 115, departmentName: '企業管理學系' }, index);
    assert.equal(absent.status, 'missing');
    assert.match(absent.message, /企業管理學系/);
    assert.equal(requested, '');
    const available = await loadApplicableRules({ departmentId: 'BA', entryYear: 114, departmentName: '企業管理學系' }, index);
    assert.equal(requested, './Major/114/BA_114.json');
    assert.equal(available.status, 'ready');
    const uiName = await loadApplicableRules({ departmentId: 'BA', entryYear: 114, departmentName: '企業管理系' }, index);
    assert.equal(requested, './Major/114/BA_114.json');
    assert.equal(uiName.status, 'ready');
  } finally { globalThis.fetch = before; }
});

test('indexed raw department rules are recognized but remain pending until normalized', async () => {
  const index = [{ entryYear: 112, departmentId: 'AS', departmentName: '大氣科學學系', programType: 'department', file: 'Major/112/AS_112.json' }];
  const before = globalThis.fetch;
  globalThis.fetch = async (url) => ({
    ok: true,
    json: async () => JSON.parse(await readFile(new URL('../Major/112/AS_112.json', import.meta.url), 'utf8')),
  });
  try {
    const result = await loadApplicableRules({ departmentId: 'AS', departmentName: '大氣科學學系', entryYear: 112 }, index);
    assert.equal(result.status, 'unavailable');
    assert.match(result.message, /尚未整理為可自動檢核格式/);
  } finally { globalThis.fetch = before; }
});

test('requirements index uses rule names and excludes non-department reference entries', async () => {
  const index = JSON.parse(await readFile(new URL('../data/requirements-index.json', import.meta.url), 'utf8'));
  const ba114 = index.find((entry) => entry.entryYear === 114 && entry.departmentId === 'BA');
  const bseSpecialization = index.find((entry) => entry.entryYear === 115 && entry.departmentId === 'BSE_SP');
  const eecsReference = index.find((entry) => entry.entryYear === 115 && entry.departmentId === 'EECS_EQ');
  assert.equal(ba114.departmentName, '企業管理學系');
  assert.equal(ba114.file, 'Major/114/BA_114.json');
  assert.equal(bseSpecialization.programType, 'specialization');
  assert.equal(eecsReference.programType, 'reference');
  assert.equal(index.some((entry) => entry.entryYear === 115 && entry.departmentId === 'BSE_SP' && entry.programType === 'department'), false);
});

test('profile department options show Chinese names and A/B sections for the six specified departments', async () => {
  const index = JSON.parse(await readFile(new URL('../data/requirements-index.json', import.meta.url), 'utf8'));
  const options = buildDepartmentOptions(index, 114);
  const splitNames = ['土木工程學系', '數學系', '機械工程學系', '企業管理學系', '資訊工程學系', '電機工程學系'];
  for (const name of splitNames) {
    assert.deepEqual(options.filter((option) => option.name === name).map((option) => option.label), [`${name}-A班`, `${name}-B班`]);
  }
  assert.ok(options.every((option) => !/[A-Za-z0-9_\[\]【】]/.test(option.name)));
  assert.ok(options.every((option) => /(?:學系|學士班)(?:[（(].*[）)])?$/.test(option.name)));
  assert.equal(options.find((option) => option.id === 'CL').label, '中國文學系');
  assert.deepEqual(options.filter((option) => option.id.startsWith('HLSS_')).map((option) => option.label), ['客家語文暨社會科學學系(社政組)', '客家語文暨社會科學學系(語文組)']);
  assert.equal(cleanDepartmentName('電機工程學系(含課程流程表)【1150930修訂版】'), '電機工程學系');
  assert.equal(cleanDepartmentName('土木工程系[1150311修訂版]'), '土木工程學系');
  assert.equal(cleanDepartmentName('地科院 學士班'), '地科院學士班');
  assert.equal(standardizeDepartmentSuffix('客家語文暨社會科學學系(社政組)'), '客家語文暨社會科學學系(社政組)');
  assert.equal(standardizeDepartmentSuffix('企業管理系'), '企業管理學系');
  assert.deepEqual(parseDepartmentSelection('BA::A'), { departmentId: 'BA', classSection: 'A' });
  assert.deepEqual(parseDepartmentSelection('AS'), { departmentId: 'AS', classSection: '' });
  assert.equal(requiresClassSection('BA'), true);
  assert.equal(requiresClassSection('MATH_MS'), true);
  assert.equal(requiresClassSection('AS'), false);
});

test('grouped math and mechanical rules remain pending without inferring A/B to a group', async () => {
  const index = [
    { entryYear: 114, departmentId: 'MATH_MS', departmentName: '數學系(數學科學組)', programType: 'department', file: 'math-ms.json' },
    { entryYear: 114, departmentId: 'MATH_SCDS', departmentName: '數學系(計算與資料科學組)', programType: 'department', file: 'math-scds.json' },
    { entryYear: 114, departmentId: 'ME_AMPM', departmentName: '機械工程學系(先進材料與精密製造組)', programType: 'department', file: 'me-ampm.json' },
  ];
  const math = await loadApplicableRules({ departmentId: 'MATH', departmentName: '數學系', classSection: 'A', entryYear: 114 }, index);
  const mechanical = await loadApplicableRules({ departmentId: 'ME', departmentName: '機械工程系', classSection: 'B', entryYear: 114 }, index);
  assert.equal(math.status, 'missing');
  assert.equal(mechanical.status, 'missing');
  assert.match(math.message, /無法確認 A／B 班對應組別/);
  assert.match(mechanical.message, /修業檢核維持待確認/);
});

test('planner required courses match the profile grade and selected semester', async () => {
  const rule = JSON.parse(await readFile(new URL('../Major/114/BA_114.json', import.meta.url), 'utf8'));
  const currentTerm = requiredCoursesForTerm(rule, 114, '1152');
  assert.deepEqual(currentTerm.map((item) => item.courseCode), ['BA2014', 'BA3001', 'BA3004', 'BA3005', 'MT2042']);
  assert.ok(currentTerm.every((item) => item.term === '二年級下學期'));
  assert.deepEqual(requiredCoursesForTerm(rule, 114, '1151').map((item) => item.courseCode), ['BA2000', 'BA2004', 'BA2015', 'BA2030', 'MT2041']);
  assert.deepEqual(requiredCoursesForTerm(rule, 114, '1162').map((item) => item.courseCode), ['BA3003']);
});
