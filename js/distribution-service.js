import { standardizeDepartmentSuffix } from './profile-options.js?v=department-name-1';

const criterionPattern = /(學制|系所|學院|年級|班別|身份|性別|指定課程|學號)\s*[:：]/g;
const priorityPattern = /優先順序\s*\d+\s*[:：]/g;
const chineseNumbers = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

function normalize(value = '') {
  return standardizeDepartmentSuffix(String(value)).replace(/[\s\-＿_]/g, '').toLowerCase();
}

function splitLimits(value) {
  return value.replace(/^限\s*/, '').split(/[、，,]/).map((item) => item.trim()).filter(Boolean);
}

function parseGroups(text) {
  const source = String(text ?? '').trim();
  if (!source) return [];
  const starts = [...source.matchAll(priorityPattern)];
  const groups = starts.length
    ? starts.map((match, index) => source.slice(match.index + match[0].length, starts[index + 1]?.index ?? source.length))
    : [source];
  return groups.map((group) => {
    const fields = [...group.matchAll(criterionPattern)];
    return fields.map((field, index) => ({
      name: field[1],
      value: group.slice(field.index + field[0].length, fields[index + 1]?.index ?? group.length).trim().replace(/[。；;\s]+$/g, ''),
    }));
  });
}

function checkListLimit(value, allowedValues) {
  if (!value.startsWith('限')) return null;
  const limits = splitLimits(value);
  if (!limits.length) return null;
  if (limits.length === 1 && limits[0] === '不限') return true;
  const negatives = limits.filter((item) => item.startsWith('非'));
  if (negatives.length) {
    if (negatives.length !== limits.length) return null;
    return !allowedValues.some((candidate) => negatives.some((limit) => normalize(limit.slice(1)) === normalize(candidate)));
  }
  return allowedValues.some((candidate) => limits.some((limit) => normalize(limit) === normalize(candidate)));
}

function checkGrade(value, context) {
  if (!value.startsWith('限') || !Number.isInteger(context.grade)) return null;
  const limits = splitLimits(value);
  if (!limits.length) return null;
  let hasPositive = false;
  let included = false;
  let hasUnknownLimit = false;
  for (const limit of limits) {
    const match = limit.match(/^(非)?([一二三四五六\d]+)年級$/);
    if (!match) { hasUnknownLimit = true; continue; }
    const grade = /^\d+$/.test(match[2]) ? Number(match[2]) : chineseNumbers[match[2]];
    if (!grade) return null;
    if (match[1]) {
      if (context.grade === grade) return false;
    } else {
      hasPositive = true;
      if (context.grade === grade) included = true;
    }
  }
  if (included) return true;
  if (hasUnknownLimit) return null;
  return hasPositive ? false : true;
}

function checkDepartment(value, context) {
  if (!value.startsWith('限') || !context.departmentName) return null;
  const limits = splitLimits(value);
  if (!limits.length) return null;
  const matchesDepartment = (value) => {
    const programPrefix = value.match(/^(輔系|雙主修|微學程|學分學程|領域專長|教育學程)[-－](.+)$/);
    if (programPrefix) {
      const programType = programPrefix[1];
      return (context.appliedPrograms ?? []).some((program) => {
        const typeName = program.typeName ?? ({ minor: '輔系', credit: '學分學程', micro: '微學程', expertise: '領域專長' })[program.type];
        return typeName === programType && normalize(program.name) === normalize(programPrefix[2]);
      });
    }
    return normalize(value) === normalize(context.departmentName);
  };
  const negatives = limits.filter((item) => item.startsWith('非'));
  if (negatives.length) {
    if (negatives.length !== limits.length) return null;
    return !negatives.some((limit) => matchesDepartment(limit.slice(1)));
  }
  return limits.some(matchesDepartment);
}

function checkCourses(value, context) {
  if (!value.startsWith('必須先修')) return null;
  const codes = [...value.matchAll(/先修\s*([A-Z]{2,4}\d{3,5})/gi)].map((match) => match[1].toUpperCase());
  if (!codes.length) return null;
  const completed = new Map((context.records ?? [])
    .filter((record) => record.confirmed && record.status === '已完成')
    .map((record) => [String(record.courseCode).split('-')[0].toUpperCase(), record]));
  if (codes.some((code) => !completed.has(code))) return false;
  const average = value.match(/平均成績達\s*(\d+(?:\.\d+)?)\s*分以上/);
  if (average) {
    const scores = codes.map((code) => {
      const score = completed.get(code)?.score;
      return score === '' || score === null || score === undefined ? Number.NaN : Number(score);
    });
    if (scores.some((score) => !Number.isFinite(score))) return null;
    return scores.reduce((sum, score) => sum + score, 0) / scores.length >= Number(average[1]);
  }
  return true;
}

function evaluateCriterion({ name, value }, context) {
  if (name === '指定課程') return checkCourses(value, context);
  if (!value.startsWith('限')) return null;
  if (name === '學制') {
    if (!context.studyLevel) return null;
    return checkListLimit(value, [context.studyLevel]);
  }
  if (name === '系所') return checkDepartment(value, context);
  if (name === '學院') {
    if (!context.collegeName) return null;
    return checkListLimit(value, [context.collegeName]);
  }
  if (name === '年級') return checkGrade(value, context);
  if (name === '班別') {
    if (!context.classSection) return null;
    return checkListLimit(value, [context.classSection]);
  }
  // 身份、性別、學號與其他尚未收集的個人條件不做猜測。
  return null;
}

/** Evaluate whether a student meets at least one of the course's distribution priority groups. */
export function evaluateDistributionEligibility(course, context = {}) {
  const text = String(course?.distributionConditionText ?? '').trim();
  if (!text) return { status: 'eligible', reason: '' };
  const groups = parseGroups(text);
  if (!groups.length || groups.every((group) => !group.length)) {
    return { status: 'unknown', reason: '分發條件待確認：格式無法判讀' };
  }
  let hasUnknown = false;
  for (const group of groups) {
    if (!group.length) { hasUnknown = true; continue; }
    const checks = group.map((criterion) => evaluateCriterion(criterion, context));
    if (checks.some((check) => check === false)) continue;
    if (checks.every((check) => check === true)) return { status: 'eligible', reason: '' };
    hasUnknown = true;
  }
  return hasUnknown
    ? { status: 'unknown', reason: '分發條件待確認：包含無法由目前個人資料確認的項目' }
    : { status: 'ineligible', reason: '不符合此課程的分發條件' };
}
