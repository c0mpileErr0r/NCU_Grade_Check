import { baseCourseCode, explainExclusion, hasWeekendMeeting } from './course-service.js?v=distribution-eligibility-1';

const slotKey = (slot, period) => `${slot.weekday}:${period}`;
const weekdayNames = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '日' };

export function offeringsForRequiredCourse(courseCode, offerings = [], classSection = '') {
  const baseCode = baseCourseCode(courseCode);
  const matches = offerings.filter((offering) => baseCourseCode(offering.courseCode) === baseCode && !hasWeekendMeeting(offering));
  const sectionOf = (offering) => String(offering.section ?? offering.courseCode.split('-')[1] ?? '').toUpperCase();
  const sections = new Set(matches.map(sectionOf));
  const hasClassSections = sections.has('A') || sections.has('B');
  return hasClassSections && ['A', 'B'].includes(String(classSection).toUpperCase())
    ? matches.filter((offering) => ['*', String(classSection).toUpperCase()].includes(sectionOf(offering)))
    : matches;
}

export function formatMeetingTime(course) {
  if (course?.timeStatus !== '可解析' || !Array.isArray(course.meetingSlots) || !course.meetingSlots.length) return '上課時間待確認';
  return course.meetingSlots.map((meeting) => {
    const weekday = weekdayNames[meeting.weekday] ?? '?';
    const periods = (meeting.periods ?? []).join('、');
    return `週${weekday}${periods ? `第${periods}節` : ''}`;
  }).join('；');
}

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

function plannerExclusionReasons(course, distributionContext, ignoreDistribution = false) {
  const reasons = explainExclusion(course, distributionContext);
  return ignoreDistribution ? reasons.filter((reason) => !reason.includes('分發條件')) : reasons;
}

function planScore(plan, required, departmentRequired, programRequiredGroups) {
  const codes = new Set(plan.courses.map((course) => baseCourseCode(course.courseCode)));
  const requiredCovered = [...required].filter((code) => codes.has(code)).length;
  const departmentRequiredCovered = [...departmentRequired].filter((code) => codes.has(code)).length;
  const programRequiredCovered = programRequiredGroups.filter((group) => group.some((code) => codes.has(code))).length;
  return [departmentRequiredCovered, requiredCovered, programRequiredCovered, plan.courses.length, plan.credits];
}

const comparePlans = (a, b, required, departmentRequired, programRequiredGroups) => {
  const sa = planScore(a, required, departmentRequired, programRequiredGroups), sb = planScore(b, required, departmentRequired, programRequiredGroups);
  for (let index = 0; index < sa.length; index += 1) if (sa[index] !== sb[index]) return sb[index] - sa[index];
  return a.codes.localeCompare(b.codes);
};

export function generateSchedules({ offerings, fixedCourses = [], avoidSlots = [], creditLimit = 18, requiredCourseCodes = [], departmentRequiredCourseCodes = [], termRequiredCourseDetails = [], programRequiredCourseGroups = [], programRequirementGroups = [], excludeCourseCodes = [], distributionContext = {}, maxResults = 5, searchBudget = 18000 }) {
  if (!Number.isInteger(Number(creditLimit)) || Number(creditLimit) < 9 || Number(creditLimit) > 50) return { plans: [], warnings: ['學分上限須介於 9 至 50 的正整數。'], excluded: [], visited: 0 };
  const avoid = new Set(avoidSlots);
  const fixedSlots = slotsForCourses(fixedCourses);
  const base = new Set(excludeCourseCodes.map(baseCourseCode));
  for (const course of fixedCourses) base.add(baseCourseCode(course.courseCode));
  const required = new Set(requiredCourseCodes.map(baseCourseCode));
  const departmentRequired = new Set(departmentRequiredCourseCodes.map(baseCourseCode));
  const termRequirementByCode = new Map(termRequiredCourseDetails.map((item) => [baseCourseCode(item.courseCode), item]));
  const programRequiredGroups = programRequiredCourseGroups.map((group) => [...new Set(group.map(baseCourseCode))]).filter((group) => group.length);
  const programRequirementDetails = programRequirementGroups.map((group) => ({
    programName: group.programName,
    courseCodes: new Set((group.courseCodes ?? []).map(baseCourseCode)),
    courses: (group.courses ?? []).map((course) => typeof course === 'string'
      ? { code: course, name: course, credits: 0 }
      : { code: course.code, name: course.name || course.code, credits: Number(course.credits) || 0 })
      .filter((course) => course.code),
  })).filter((group) => group.courseCodes.size);
  const programRequiredCodes = new Set(programRequiredGroups.flat());
  const requiredOfferingCodes = new Set();
  for (const code of required) {
    for (const offering of offeringsForRequiredCourse(code, offerings, distributionContext.classSection)) {
      requiredOfferingCodes.add(String(offering.courseCode).toUpperCase());
    }
  }
  const excluded = offerings.map((course) => {
    const code = baseCourseCode(course.courseCode);
    const programReasons = programRequirementDetails.filter((group) => group.courseCodes.has(code))
      .map((group) => `學程待修：${group.programName}`);
    return {
      course,
      programReasons,
      reasons: plannerExclusionReasons(course, distributionContext, requiredOfferingCodes.has(String(course.courseCode).toUpperCase())),
    };
  }).filter((item) => item.reasons.length)
    .sort((a, b) => Number(b.programReasons.length > 0) - Number(a.programReasons.length > 0)
      || a.course.courseCode.localeCompare(b.course.courseCode, 'en'));
  const offeredProgramCodes = new Set(offerings.map((course) => baseCourseCode(course.courseCode)));
  const missingOfferings = new Map();
  for (const group of programRequirementDetails) for (const course of group.courses) {
    const code = baseCourseCode(course.code);
    if (!group.courseCodes.has(code) || offeredProgramCodes.has(code)) continue;
    if (!missingOfferings.has(code)) missingOfferings.set(code, { course, programReasons: new Set() });
    missingOfferings.get(code).programReasons.add(`學程待修：${group.programName}`);
  }
  for (const [code, item] of missingOfferings) excluded.push({
    course: {
      courseCode: code,
      courseNameZh: item.course.name || code,
      credits: item.course.credits,
      noOffering: true,
    },
    programReasons: [...item.programReasons],
    reasons: ['本學期沒有開課班次'],
  });
  excluded.sort((a, b) => Number(b.programReasons.length > 0) - Number(a.programReasons.length)
    || Number(Boolean(b.course.noOffering)) - Number(Boolean(a.course.noOffering))
    || a.course.courseCode.localeCompare(b.course.courseCode, 'en'));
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
  if ([...required].some((code) => !offeringsForRequiredCourse(code, offerings, distributionContext.classSection)
    .some((course) => plannerExclusionReasons(course, distributionContext, true).length === 0))) {
    warnings.push('部分本學期應修必修沒有符合班別、開課狀態與時段條件且可納入的班次，無法保證本學期涵蓋。');
  }
  for (const code of departmentRequired) {
    const classOfferings = offeringsForRequiredCourse(code, offerings, distributionContext.classSection);
    const hasEligibleOffering = classOfferings.some((course) => plannerExclusionReasons(course, distributionContext, true).length === 0
      && Number.isFinite(course.credits) && !base.has(baseCourseCode(course.courseCode))
      && meetsAvoidSlots(course, avoid) && !overlaps(course, fixedSlots));
    if (!hasEligibleOffering) warnings.push(`系定必修 ${code} 沒有符合 ${distributionContext.classSection ? `${distributionContext.classSection} 班別、` : ''}開課狀態、時段與學分限制的可排班次。`);
  }
  if (warnings.some((message) => message.includes('超過') || message.includes('固定課程'))) return { plans: [], warnings, excluded, visited: 0 };

  const eligible = offerings.filter((course) => plannerExclusionReasons(
    course, distributionContext, requiredOfferingCodes.has(String(course.courseCode).toUpperCase()),
  ).length === 0
    && Number.isFinite(course.credits) && !base.has(baseCourseCode(course.courseCode))
    && (!required.has(baseCourseCode(course.courseCode)) || requiredOfferingCodes.has(String(course.courseCode).toUpperCase()))
    && meetsAvoidSlots(course, avoid) && !overlaps(course, fixedSlots));
  const groups = new Map();
  for (const course of eligible) {
    const code = baseCourseCode(course.courseCode);
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(course);
  }
  const orderedGroups = [...groups.entries()].sort((a, b) => Number(departmentRequired.has(b[0])) - Number(departmentRequired.has(a[0]))
    || Number(required.has(b[0])) - Number(required.has(a[0]))
    || Number(programRequiredCodes.has(b[0])) - Number(programRequiredCodes.has(a[0]))
    || a[0].localeCompare(b[0]));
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
    beam = [...deduped.values()].sort((a, b) => comparePlans({ ...a, codes: a.courses.map((course) => course.courseCode).sort().join(',') }, { ...b, codes: b.courses.map((course) => course.courseCode).sort().join(',') }, required, departmentRequired, programRequiredGroups)).slice(0, beamWidth);
  }
  const candidates = beam.filter((plan) => plan.courses.length).map((plan) => {
    const courses = [...fixedCourses, ...plan.courses].map((course) => {
      const courseCode = baseCourseCode(course.courseCode);
      const gapReasons = [];
      const termRequirement = termRequirementByCode.get(courseCode);
      if (termRequirement) gapReasons.push(`本學期${termRequirement.category === '系必修' ? '系定' : '院定'}必修：${termRequirement.courseName}`);
      for (const group of programRequirementDetails) if (group.courseCodes.has(courseCode)) gapReasons.push(`已申請學程待修：${group.programName}`);
      if (!gapReasons.length) gapReasons.push(course.manualPlannerFixed ? '手動加入的試排固定課程' : course.fixedRecord ? '固定課程（已選上／修習中）' : '一般候選課程，計入修課學分');
      return { ...course, gapReasons: [...new Set(gapReasons)] };
    });
    const codes = courses.map((course) => course.courseCode).sort().join(',');
    const requiredCovered = [...required].filter((code) => courses.some((course) => baseCourseCode(course.courseCode) === code)).length;
    const departmentRequiredCovered = [...departmentRequired].filter((code) => courses.some((course) => baseCourseCode(course.courseCode) === code)).length;
    const courseCodes = new Set(courses.map((course) => baseCourseCode(course.courseCode)));
    const programRequiredCovered = programRequiredGroups.filter((group) => group.some((code) => courseCodes.has(code))).length;
    return { courses, codes, credits: courses.reduce((sum, course) => sum + Number(course.credits || 0), 0), requiredCovered, requiredTotal: required.size, departmentRequiredCovered, departmentRequiredTotal: departmentRequired.size, programRequiredCovered, programRequiredTotal: programRequiredGroups.length, addedCredits: plan.credits };
  }).sort((a, b) => comparePlans(a, b, required, departmentRequired, programRequiredGroups));
  const unique = [];
  const seen = new Set();
  for (const plan of candidates) if (!seen.has(plan.codes)) { seen.add(plan.codes); unique.push(plan); if (unique.length >= maxResults) break; }
  if (!unique.length && !warnings.length) warnings.push('依目前開課狀態、時段與限制，沒有可行組合。請查看未納入原因或調整條件。');
  return { plans: unique, warnings, excluded, visited };
}
