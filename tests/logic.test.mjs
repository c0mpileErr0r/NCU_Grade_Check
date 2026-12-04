import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { generateSchedules } from '../js/planner.js';
import { explainExclusion, isPlannerEligible } from '../js/course-service.js';
import { parseTranscript, validateDraft } from '../js/records.js';
import { evaluateProgress, loadApplicableRules } from '../js/rule-service.js';
import { demoRepository } from '../js/data-store.js';

const openCourse = (courseCode, weekday, periods, credits = 3, sourcePrefix = 'CS') => ({
  id: courseCode, semester: '1152', sourceFile: 'test.txt', sourcePrefix, sourceUrl: '', sourceRowId: courseCode,
  courseCode, courseNameZh: `課程${courseCode}`, credits, meetingSlots: [{ weekday, periods, room: 'TEST' }],
  offeringStatus: '開放初選', distributionStatus: '未標示限制', timeStatus: '可解析', retrievedAt: '2026-12-02',
});

test('course import matches the finalized 1152 dataset counts and closed classes stay excluded', async () => {
  const data = JSON.parse(await readFile(new URL('../data/1152/offerings.json', import.meta.url), 'utf8'));
  assert.equal(data.files.length, 100);
  assert.equal(data.declaredTotal, 2148);
  assert.equal(data.offerings.length, 2148);
  assert.equal(data.offerings.filter((course) => course.offeringStatus === '不開放初選').length, 2148);
  assert.ok(data.offerings.filter((course) => course.timeStatus === '可解析').length > 2000);
  assert.deepEqual(explainExclusion(data.offerings[0]).includes('不開放初選'), true);
  assert.equal(data.offerings.some(isPlannerEligible), false);
});

test('planner enforces time conflicts, avoided slots, fixed courses, and credit limit', () => {
  const courses = [
    openCourse('CS1001-A', 1, ['1', '2'], 3),
    openCourse('CS1002-A', 1, ['2', '3'], 3),
    openCourse('CS1003-A', 2, ['1', '2'], 4),
    openCourse('CS1004-A', 3, ['4'], 3),
  ];
  const result = generateSchedules({ offerings: courses, creditLimit: 6, avoidSlots: ['3:4'], requiredCourseCodes: ['CS1001'], maxResults: 5 });
  assert.ok(result.plans.length > 0);
  assert.ok(result.plans.length <= 5);
  for (const plan of result.plans) {
    assert.ok(plan.credits <= 6);
    assert.ok(!plan.courses.some((course) => course.courseCode === 'CS1004-A'));
    const codes = plan.courses.map((course) => course.courseCode);
    assert.ok(!(codes.includes('CS1001-A') && codes.includes('CS1002-A')));
  }
  assert.equal(result.plans[0].requiredCovered, 1);
  assert.deepEqual(result.plans.map((plan) => plan.requiredCovered), [...result.plans.map((plan) => plan.requiredCovered)].sort((a, b) => b - a));
  assert.equal(generateSchedules({ offerings: courses, fixedCourses: [openCourse('CSFIX-A', 1, ['1', '2'], 18)], creditLimit: 12 }).plans.length, 0);
});

test('transcript parsing proposes precise code or unique-name matches but does not confirm them', () => {
  const offerings = [openCourse('CS1001-A', 1, ['1'], 3)];
  offerings[0].courseNameZh = '程式設計';
  const [draft] = parseTranscript('CS1001-A\t程式設計\t1142\t3 學分\t已完成', offerings, []);
  assert.equal(draft.courseName, '程式設計');
  assert.equal(draft.term, '1142');
  assert.equal(draft.credits, 3);
  assert.equal(draft.status, '已完成');
  assert.equal(draft.confidence, 'high');
  assert.equal(validateDraft(draft, [], []).length, 0);
  assert.equal(Object.hasOwn(draft, 'confirmed'), false);
  const [nameOnly] = parseTranscript('程式設計 1142 3 學分 已完成', offerings, []);
  assert.equal(nameOnly.courseCode, 'CS1001');
  assert.equal(nameOnly.parseStatus, '唯一課名配對，仍須確認');
  assert.equal(nameOnly.confidence, 'medium');
});

test('duplicate or unknown records cannot be confirmed without correction', () => {
  const offerings = [openCourse('CS1001-A', 1, ['1'], 3)];
  const [unknown] = parseTranscript('ZZ9999\t未知課程\t1142\t3 學分\t已完成', offerings, []);
  assert.ok(validateDraft(unknown, [], []).length > 0);
  const [known] = parseTranscript('CS1001-A\t程式\t1142\t3 學分\t已完成', offerings, []);
  const duplicate = { ...known, id: 'second' };
  assert.ok(validateDraft(known, [], [known, duplicate]).some((error) => error.includes('重複')));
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

test('rule lookup never falls back to another admission year and flags the available truncated rule', async () => {
  const index = [{ entryYear: 114, departmentId: 'BA', departmentName: '企業管理學系', programType: 'department', file: 'Required_Subjects/114/BA_114.json' }];
  const before = globalThis.fetch;
  let requested = '';
  globalThis.fetch = async (url) => {
    requested = String(url);
    return { ok: true, json: async () => JSON.parse(await readFile(new URL('../Required_Subjects/114/BA_114.json', import.meta.url), 'utf8')) };
  };
  try {
    const absent = await loadApplicableRules({ departmentId: 'BA', entryYear: 115, departmentName: '企業管理學系' }, index);
    assert.equal(absent.status, 'missing');
    assert.equal(requested, '');
    const available = await loadApplicableRules({ departmentId: 'BA', entryYear: 114, departmentName: '企業管理學系' }, index);
    assert.equal(requested, './Required_Subjects/114/BA_114.json');
    assert.equal(available.status, 'needs-review');
  } finally { globalThis.fetch = before; }
});
