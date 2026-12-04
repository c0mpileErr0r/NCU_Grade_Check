import { baseCourseCode, explainExclusion, isPlannerEligible } from './course-service.js';

const slotKey = (slot, period) => `${slot.weekday}:${period}`;

export function slotsForCourses(courses = []) {
  const slots = new Set();
  for (const course of courses) for (const meeting of course.meetingSlots ?? []) for (const period of meeting.periods ?? []) slots.add(slotKey(meeting, period));
  return slots;
}

export function findFixedCourses(records, offerings, term, selectedIds = null) {
  const requiredRecords = records.filter((record) => record.confirmed && record.term === term && ['已選上', '修習中'].includes(record.status));
  const fixed = [];
  const issues = [];
  for (const record of requiredRecords) {
    const matches = offerings.filter((offering) => offering.courseCode.toUpperCase() === record.courseCode.toUpperCase());
    const chosen = matches.length === 1 ? matches[0] : null;
    const isSelected = selectedIds ? selectedIds.includes(record.id) : true;
    if (isSelected && (!chosen || chosen.timeStatus !== '可解析')) issues.push(`${record.courseCode} 的本學期時段無法從班次資料確認。`);
    if (isSelected && chosen) fixed.push({ ...chosen, id: record.id, fixedRecord: record });
  }
  return { fixed, issues, records: requiredRecords };
}

function meetsAvoidSlots(course, avoidSlots) {
  for (const meeting of course.meetingSlots ?? []) for (const period of meeting.periods ?? []) if (avoidSlots.has(slotKey(meeting, period))) return false;
  return true;
}

function overlaps(course, slots) {
  for (const meeting of course.meetingSlots ?? []) for (const period of meeting.periods ?? []) if (slots.has(slotKey(meeting, period))) return true;
  return false;
}

function planScore(plan, required) {
  const codes = new Set(plan.courses.map((course) => baseCourseCode(course.courseCode)));
  const requiredCovered = [...required].filter((code) => codes.has(code)).length;
  return [requiredCovered, plan.courses.length, plan.credits];
}

const comparePlans = (a, b, required) => {
  const sa = planScore(a, required), sb = planScore(b, required);
  for (let index = 0; index < sa.length; index += 1) if (sa[index] !== sb[index]) return sb[index] - sa[index];
  return a.codes.localeCompare(b.codes);
};

export function generateSchedules({ offerings, fixedCourses = [], avoidSlots = [], creditLimit = 18, requiredCourseCodes = [], excludeCourseCodes = [], maxResults = 5, searchBudget = 18000 }) {
  if (!Number.isInteger(Number(creditLimit)) || Number(creditLimit) < 1) return { plans: [], warnings: ['學分上限須為正整數。'], excluded: [], visited: 0 };
  const avoid = new Set(avoidSlots);
  const fixedSlots = slotsForCourses(fixedCourses);
  const base = new Set(excludeCourseCodes.map(baseCourseCode));
  for (const course of fixedCourses) base.add(baseCourseCode(course.courseCode));
  const excluded = offerings.map((course) => ({ course, reasons: explainExclusion(course) })).filter((item) => item.reasons.length);
  const required = new Set(requiredCourseCodes.map(baseCourseCode));
  const fixedCredits = fixedCourses.reduce((sum, course) => sum + Number(course.credits || 0), 0);
  const warnings = [];
  const occupied = new Set();
  for (const course of fixedCourses) {
    if (!course.meetingSlots?.length || course.timeStatus && course.timeStatus !== '可解析') warnings.push(`${course.courseCode} 固定課程時段未能解析，暫停產生組合。`);
    if (!meetsAvoidSlots(course, avoid)) warnings.push(`${course.courseCode} 固定課程落在已設定的避開時段，請調整偏好。`);
    if (overlaps(course, occupied)) warnings.push(`${course.courseCode} 與其他固定課程時段重疊，請先檢查修課紀錄。`);
    for (const meeting of course.meetingSlots ?? []) for (const period of meeting.periods ?? []) occupied.add(slotKey(meeting, period));
  }
  if (fixedCredits > Number(creditLimit)) warnings.push(`固定課程已達 ${fixedCredits} 學分，超過 ${creditLimit} 學分上限。`);
  if ([...required].some((code) => !offerings.some((course) => baseCourseCode(course.courseCode) === code && isPlannerEligible(course)))) warnings.push('部分主系必修沒有可納入的已開課班次，無法保證本學期涵蓋。');
  if (warnings.some((message) => message.includes('超過') || message.includes('固定課程'))) return { plans: [], warnings, excluded, visited: 0 };

  const eligible = offerings.filter((course) => isPlannerEligible(course)
    && Number.isFinite(course.credits) && !base.has(baseCourseCode(course.courseCode))
    && meetsAvoidSlots(course, avoid) && !overlaps(course, fixedSlots));
  const groups = new Map();
  for (const course of eligible) {
    const code = baseCourseCode(course.courseCode);
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(course);
  }
  const orderedGroups = [...groups.entries()].sort((a, b) => Number(required.has(b[0])) - Number(required.has(a[0])) || a[0].localeCompare(b[0]));
  const mandatoryBlock = new Set();
  for (const [code, choices] of orderedGroups) {
    if (!required.has(code)) continue;
    const fits = choices.filter((course) => Number(course.credits) + fixedCredits <= Number(creditLimit));
    if (!fits.length) { mandatoryBlock.add(code); continue; }
  }
  const limit = Number(creditLimit) - fixedCredits;
  let beam = [{ courses: [], credits: 0, slots: new Set(fixedSlots) }];
  let visited = 0;
  const beamWidth = 45;
  for (const [code, choices] of orderedGroups) {
    if (visited >= searchBudget) break;
    const next = [];
    for (const current of beam) {
      visited += 1;
      next.push(current);
      if (base.has(code) || mandatoryBlock.has(code)) continue;
      for (const course of choices) {
        const credits = current.credits + Number(course.credits);
        if (credits > limit || overlaps(course, current.slots)) continue;
        const slots = new Set(current.slots);
        for (const meeting of course.meetingSlots) for (const period of meeting.periods) slots.add(slotKey(meeting, period));
        next.push({ courses: [...current.courses, course], credits, slots });
      }
    }
    const deduped = new Map();
    for (const plan of next) {
      const signature = plan.courses.map((course) => course.courseCode).sort().join('|');
      if (!deduped.has(signature)) deduped.set(signature, plan);
    }
    beam = [...deduped.values()].sort((a, b) => comparePlans({ ...a, codes: a.courses.map((course) => course.courseCode).sort().join(',') }, { ...b, codes: b.courses.map((course) => course.courseCode).sort().join(',') }, required)).slice(0, beamWidth);
  }
  const candidates = beam.filter((plan) => plan.courses.length).map((plan) => {
    const courses = [...fixedCourses, ...plan.courses];
    const codes = courses.map((course) => course.courseCode).sort().join(',');
    const requiredCovered = [...required].filter((code) => courses.some((course) => baseCourseCode(course.courseCode) === code)).length;
    return { courses, codes, credits: courses.reduce((sum, course) => sum + Number(course.credits || 0), 0), requiredCovered, addedCredits: plan.credits };
  }).sort((a, b) => comparePlans(a, b, required));
  const unique = [];
  const seen = new Set();
  for (const plan of candidates) if (!seen.has(plan.codes)) { seen.add(plan.codes); unique.push(plan); if (unique.length >= maxResults) break; }
  if (!unique.length && !warnings.length) warnings.push('依目前開課狀態、時段與限制，沒有可行組合。請查看未納入原因或調整條件。');
  return { plans: unique, warnings, excluded, visited };
}
