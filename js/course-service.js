import { evaluateDistributionEligibility } from './distribution-service.js?v=distribution-eligibility-1';

export const baseCourseCode = (value = '') => String(value).trim().toUpperCase().split('-')[0];

export async function loadCourseData() {
  const response = await fetch('./data/1152/offerings.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`課程資料載入失敗（${response.status}）。請確認以本機伺服器開啟網頁後重試。`);
  const data = await response.json();
  if (data.semester !== '1152' || data.offerings.length !== data.declaredTotal) throw new Error('開課資料版本或班次數量不一致，暫停產生排課結果。');
  return data;
}

export function groupCourseCatalog(offerings = []) {
  const groups = new Map();
  for (const offering of offerings) {
    const code = baseCourseCode(offering.courseCode);
    if (!groups.has(code)) groups.set(code, { code, name: offering.courseNameZh, credits: offering.credits, offerings: [] });
    const group = groups.get(code);
    group.offerings.push(offering);
    if (group.name !== offering.courseNameZh || group.credits !== offering.credits) group.ambiguous = true;
  }
  return groups;
}

export function explainExclusion(course, distributionContext = {}) {
  const reasons = [];
  if (course.offeringStatus === '不開放初選') reasons.push('不開放初選');
  else if (course.offeringStatus !== '開放初選') reasons.push('開課狀態未確認');
  if (course.timeStatus !== '可解析' || !course.meetingSlots?.length) reasons.push('上課時段需人工確認');
  if (hasWeekendMeeting(course)) reasons.push('週末課程不納入排課');
  const distribution = evaluateDistributionEligibility(course, distributionContext);
  if (distribution.status !== 'eligible') reasons.push(distribution.reason);
  if (!Number.isFinite(course.credits) || course.credits < 0) reasons.push('學分資料無效');
  return reasons;
}

export function hasWeekendMeeting(course) {
  return (course.meetingSlots ?? []).some((meeting) => [6, 7].includes(Number(meeting.weekday)));
}

export function isPlannerEligible(course, distributionContext = {}) { return explainExclusion(course, distributionContext).length === 0; }
