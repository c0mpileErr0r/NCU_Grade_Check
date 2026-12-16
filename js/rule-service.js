import { cleanDepartmentName, standardizeDepartmentSuffix } from './profile-options.js?v=department-name-1';

export async function loadRuleIndex() {
  const response = await fetch('./data/requirements-index.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('修業規則索引無法載入。');
  return response.json();
}

export async function loadMajorDepartmentIndex(entryYear) {
  const year = Number(entryYear);
  if (!Number.isInteger(year)) throw new Error('請先選擇有效的入學學年。');
  const response = await fetch(`./data/major-departments/${year}.json`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${year} 學年度的 Major 系所清單無法載入。`);
  const index = await response.json();
  if (!Array.isArray(index)) throw new Error(`${year} 學年度的 Major 系所清單格式錯誤。`);
  return index;
}

export async function loadSchoolRequiredRules() {
  const response = await fetch('./Major/校定必修/共同必修_111起.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('校定共同必修規則無法載入。');
  const rules = await response.json();
  if (!Array.isArray(rules.requiredItems) || !Number.isInteger(Number(rules.applicableAdmissionYear))) {
    throw new Error('校定共同必修規則格式錯誤。');
  }
  return rules;
}

const gradeNumbers = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

function ruleTermMatches(value, targetGrade, targetSemester) {
  const term = String(value ?? '').replace(/\s/g, '');
  const gradeMatch = term.match(/([一二三四五六\d]+)年級/);
  if (!gradeMatch) return false;
  const gradeToken = gradeMatch[1];
  const grade = /^\d+$/.test(gradeToken) ? Number(gradeToken) : gradeNumbers[gradeToken];
  if (grade !== targetGrade) return false;
  if (targetSemester === 1) return /上學期|第一學期|第1學期/.test(term);
  return /下學期|第二學期|第2學期/.test(term);
}

function schoolBaseCode(record) {
  return String(record?.courseCode ?? '').trim().toUpperCase().split('-')[0];
}

function schoolCourseName(record) {
  return String(record?.courseName ?? '').normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '').toUpperCase();
}

function uniqueSchoolRecords(records) {
  const unique = new Map();
  for (const record of records) {
    const code = schoolBaseCode(record);
    if (code && !unique.has(code)) unique.set(code, record);
  }
  return [...unique.values()];
}

function schoolRecordCredits(records, prefixes) {
  const acceptedPrefixes = prefixes.map((prefix) => String(prefix).toUpperCase());
  return uniqueSchoolRecords(records.filter((record) => acceptedPrefixes.some((prefix) => schoolBaseCode(record).startsWith(prefix))))
    .reduce((sum, record) => sum + Number(record.credits || 0), 0);
}

function completedRequirementStatus(completed, inProgress, target) {
  if (completed >= target) return '已完成';
  if (completed + inProgress >= target) return '修習中';
  if (inProgress > 0) return '修習中';
  return '尚缺';
}

function buildSchoolRequirement(item, profile, completed, inProgress) {
  const base = {
    name: item.name,
    credits: Number(item.credits ?? 0),
    measure: item.measure ?? (item.credits ? `${item.credits} 學分` : '依學期數規定'),
    group: 'school', schoolPolicy: true,
    source: `Major/校定必修.pdf；第${item.article}條；國立中央大學共同必修細則`,
    sourceLink: './Major/校定必修.pdf',
  };
  const prefix = String(item.courseCodePrefix ?? '').toUpperCase();
  if (item.id === 'chinese') {
    const nameRules = item.courseNameRules ?? [];
    const matchesRule = (record, rule) => {
      const name = schoolCourseName(record);
      return (rule.matchAny ?? []).some((candidate) => name.includes(schoolCourseName({ courseName: candidate })));
    };
    const completedCourses = uniqueSchoolRecords(completed);
    const inProgressCourses = uniqueSchoolRecords(inProgress);
    const completedLabels = nameRules.filter((rule) => completedCourses.some((record) => matchesRule(record, rule))).map((rule) => rule.label);
    const pendingLabels = nameRules.filter((rule) => !completedLabels.includes(rule.label)
      && inProgressCourses.some((record) => matchesRule(record, rule))).map((rule) => rule.label);
    const missingLabels = nameRules.map((rule) => rule.label).filter((label) => !completedLabels.includes(label));
    const done = nameRules.length > 0 && missingLabels.length === 0;
    return {
      ...base,
      status: done ? '已完成' : pendingLabels.length ? '修習中' : '尚缺',
      evidence: done
        ? `依已確認課程名稱辨識完成：${completedLabels.join('、')}。`
        : `依已確認課程名稱比對：已完成 ${completedLabels.join('、') || '—'}${pendingLabels.length ? `；修習中 ${pendingLabels.join('、')}` : ''}；尚缺 ${missingLabels.filter((label) => !pendingLabels.includes(label)).join('、') || '—'}。`,
    };
  }
  if (item.id === 'foreign-language') {
    const doneCredits = schoolRecordCredits(completed, [prefix]);
    const activeCredits = schoolRecordCredits(inProgress, [prefix]);
    const status = completedRequirementStatus(doneCredits, activeCredits, Number(item.credits ?? 0));
    return {
      ...base, status,
      evidence: `依課號 ${prefix} 開頭比對：已完成 ${doneCredits} / ${item.credits} 學分${activeCredits ? `，另有 ${activeCredits} 學分修習中／已選上` : ''}。`,
    };
  }
  if (item.id === 'general-education') {
    const prefixes = item.generalEducationCreditPrefixes ?? ['CC', 'GS'];
    const corePrefix = String(item.coreCourseCodePrefix ?? 'CC').toUpperCase();
    const generalCompleted = uniqueSchoolRecords(completed.filter((record) => prefixes.some((value) => schoolBaseCode(record).startsWith(value))));
    const generalInProgress = uniqueSchoolRecords(inProgress.filter((record) => prefixes.some((value) => schoolBaseCode(record).startsWith(value))));
    const doneCredits = generalCompleted.reduce((sum, record) => sum + Number(record.credits || 0), 0);
    const activeCredits = generalInProgress.reduce((sum, record) => sum + Number(record.credits || 0), 0);
    const domainMap = item.coreCourseDomains ?? {};
    const areasFor = (record) => domainMap[schoolBaseCode(record)]?.domains ?? [];
    const completedCore = generalCompleted.filter((record) => schoolBaseCode(record).startsWith(corePrefix));
    const activeCore = generalInProgress.filter((record) => schoolBaseCode(record).startsWith(corePrefix));
    const completedAreas = [...new Set(completedCore.flatMap(areasFor))];
    const activeAreas = [...new Set(activeCore.flatMap(areasFor))];
    const completedCoreEvidence = completedCore.flatMap((record) => {
      const syllabus = domainMap[schoolBaseCode(record)];
      return (syllabus?.domains ?? []).map((area) => `${schoolBaseCode(record)} ${syllabus.courseName ?? record.courseName ?? ''}：${area}`);
    });
    const activeCoreEvidence = activeCore.flatMap((record) => {
      const syllabus = domainMap[schoolBaseCode(record)];
      return (syllabus?.domains ?? []).map((area) => `${schoolBaseCode(record)} ${syllabus.courseName ?? record.courseName ?? ''}：${area}（修習中）`);
    });
    const unknownCoreCodes = [...new Set([...completedCore, ...activeCore].filter((record) => !areasFor(record).length).map(schoolBaseCode))];
    const areaTarget = Number(item.minimumCoreDomains ?? 1);
    const areaSatisfied = completedAreas.length >= areaTarget;
    const areaInProgress = !areaSatisfied && completedAreas.length + activeAreas.filter((area) => !completedAreas.includes(area)).length >= areaTarget;
    const status = doneCredits >= Number(item.credits ?? 0) && areaSatisfied ? '已完成'
      : doneCredits + activeCredits >= Number(item.credits ?? 0) && areaInProgress ? '修習中'
        : unknownCoreCodes.length && completedAreas.length < areaTarget ? '待確認'
          : activeCredits > 0 ? '修習中' : '尚缺';
    const areaText = completedCoreEvidence.length ? completedCoreEvidence.join('；') : '尚未由已完成課程證實';
    const activeAreaText = activeCoreEvidence.length ? `；修習中領域：${activeCoreEvidence.join('；')}` : '';
    const unknownText = unknownCoreCodes.length ? `；找不到綱要領域資料的 CC 課號：${unknownCoreCodes.join('、')}` : '';
    return {
      ...base, status,
      evidence: `已完成通識學分 ${doneCredits} / ${item.credits}（CC 核心通識與 GS 通識選修）；已完成核心課程領域：${areaText}${activeAreaText}${activeCredits ? `；另有 ${activeCredits} 學分修習中／已選上` : ''}${unknownText}。領域依 ${item.coreCourseDomainsSemester ?? '目前'} 學期課程綱要判讀。`,
    };
  }
  if (item.id === 'physical-education') {
    const physicalRecords = (source) => source.filter((record) => schoolBaseCode(record).startsWith(prefix));
    const firstYearRecords = (source) => physicalRecords(source).filter((record) => {
      const term = String(record.term ?? '');
      const academicYear = Number(term.slice(0, 3));
      return /^\d{4}$/.test(term) && academicYear - Number(profile?.entryYear) + 1 === 1;
    });
    const asTerms = (source) => new Set(source.map((record) => `${schoolBaseCode(record)}:${record.term}`));
    const completedTerms = asTerms(firstYearRecords(completed));
    const inProgressTerms = [...asTerms(firstYearRecords(inProgress))].filter((key) => !completedTerms.has(key));
    const excludedNames = (item.excludeCourseNameIncludes ?? []).map((name) => schoolCourseName({ courseName: name }));
    const isExcludedCourseName = (record) => excludedNames.some((name) => schoolCourseName(record).includes(name));
    const additionalCourseCodes = (source) => new Set(uniqueSchoolRecords(physicalRecords(source).filter((record) => !isExcludedCourseName(record))).map(schoolBaseCode));
    const additionalCompletedCodes = additionalCourseCodes(completed);
    const additionalInProgressCodes = [...additionalCourseCodes(inProgress)].filter((code) => !additionalCompletedCodes.has(code));
    const freshmanTarget = Number(item.requiredFirstYearCourses ?? 2);
    const additionalTarget = Number(item.additionalCourseCount ?? 3);
    const freshmanComplete = completedTerms.size >= freshmanTarget;
    const additionalComplete = additionalCompletedCodes.size >= additionalTarget;
    const status = freshmanComplete && additionalComplete ? '已完成'
      : inProgressTerms.length || additionalInProgressCodes.length ? '修習中' : '尚缺';
    return {
      ...base, status,
      evidence: `依課號 ${prefix} 開頭比對：大一期間已完成 ${Math.min(completedTerms.size, freshmanTarget)} / ${freshmanTarget} 門；另已完成 ${Math.min(additionalCompletedCodes.size, additionalTarget)} / ${additionalTarget} 門不同課號的其他體育課（排除課名含「大一體育」者）${inProgressTerms.length ? `；大一課程另有 ${inProgressTerms.length} 門修習中／已選上` : ''}${additionalInProgressCodes.length ? `；其他體育課另有 ${additionalInProgressCodes.length} 個課號修習中／已選上` : ''}。`,
    };
  }
  if (item.id === 'service-learning') {
    const nameToken = schoolCourseName({ courseName: item.courseNameIncludes ?? '服務學習課程' });
    const matches = (record) => schoolCourseName(record).includes(nameToken);
    const completedCodes = new Set(uniqueSchoolRecords(completed.filter(matches)).map(schoolBaseCode));
    const inProgressCodes = [...new Set(inProgress.filter(matches).map(schoolBaseCode))].filter((code) => !completedCodes.has(code));
    const target = Number(item.requiredDistinctCourseCodes ?? 2);
    const status = completedCodes.size >= target ? '已完成'
      : (completedCodes.size + inProgressCodes.length >= target || inProgressCodes.length > 0) ? '修習中' : '尚缺';
    return {
      ...base, status,
      evidence: `依課程名稱包含「${item.courseNameIncludes ?? '服務學習課程'}」辨識：已完成 ${Math.min(completedCodes.size, target)} / ${target} 個不同課號${inProgressCodes.length ? `；另有 ${inProgressCodes.length} 個課號修習中／已選上` : ''}。${completedCodes.size >= target ? `已完成課號：${[...completedCodes].join('、')}。` : ''}`,
    };
  }
  return {
    ...base, status: '待確認',
    evidence: `${item.description} 修課紀錄尚未依此項規則自動判讀，請依正式資料人工核對。`,
  };
}

export function requiredCoursesForTerm(rule, entryYear, planningTerm) {
  const year = Number(entryYear);
  const termText = String(planningTerm ?? '');
  const academicYear = Number(termText.slice(0, 3));
  const semester = Number(termText.slice(3));
  const grade = academicYear - year + 1;
  if (!rule || !Number.isInteger(year) || !Number.isInteger(academicYear)
    || ![1, 2].includes(semester) || grade < 1 || grade > 6) return [];

  const courses = new Map();
  const addRequirement = (item, category) => {
    const components = Array.isArray(item.components) && item.components.length ? item.components : [item];
    for (const component of components) {
      const term = component.term ?? item.term;
      const courseCode = String(component.courseCode ?? '').trim().toUpperCase();
      if (!ruleTermMatches(term, grade, semester) || !/^[A-Z]{2,4}\d{3,5}$/.test(courseCode)) continue;
      const prior = courses.get(courseCode);
      if (prior) {
        if (category === '系必修') prior.category = '系必修';
      } else courses.set(courseCode, {
        courseCode,
        courseName: component.name ?? item.name ?? courseCode,
        credits: Number(component.credits ?? item.credits ?? 0),
        category,
        term,
      });
    }
  };

  for (const [list, category] of [
    [rule.collegeRequiredCourses, '院必修'],
    [rule.departmentRequiredCourses, '系必修'],
    [rule.college, '院必修'],
    [rule.department, '系必修'],
  ]) if (Array.isArray(list)) for (const item of list) addRequirement(item, category);

  return [...courses.values()].sort((a, b) => a.courseCode.localeCompare(b.courseCode, 'en'));
}

export async function loadApplicableRules(profile, index) {
  if (!profile?.departmentId || !profile?.entryYear) return { status: 'missing-profile', rule: null, message: '請先完成系所與入學學年設定。' };
  const profileDepartmentName = standardizeDepartmentSuffix(profile.departmentName || profile.departmentId);
  const match = index.find((item) => Number(item.entryYear) === Number(profile.entryYear) && item.departmentId === profile.departmentId && item.programType === 'department');
  if (!match) {
    const groupedMatches = index.filter((item) => Number(item.entryYear) === Number(profile.entryYear)
      && item.programType === 'department' && item.departmentId.startsWith(`${profile.departmentId}_`));
    if (groupedMatches.length) return {
      status: 'missing', rule: null,
      message: `${profile.entryYear} 學年度的${profileDepartmentName}${profile.classSection ? ` ${profile.classSection}班` : ''}規則依組別分列；現有資料無法確認 A／B 班對應組別，修業檢核維持待確認。`,
      groupedEntries: groupedMatches,
    };
    return { status: 'missing', rule: null, message: `尚未載入 ${profile.entryYear} 入學年、${profileDepartmentName} 的核定規則；不會套用其他年度資料。` };
  }
  const response = await fetch(`./${match.file}`, { cache: 'no-store' });
  if (!response.ok) return { status: 'unavailable', rule: null, indexEntry: match, message: `規則來源 ${match.file} 無法載入。` };
  const rule = await response.json();
  const ruleYear = rule.program?.applicableAdmissionYear ?? rule.academicYear;
  const ruleDepartmentId = rule.program?.departmentId ?? rule.program?.departmentCode ?? rule.abbreviation;
  const ruleDepartmentName = rule.program?.department ?? rule.unitName;
  const departmentMatches = ruleDepartmentId
    ? ruleDepartmentId === match.departmentId
    : ruleDepartmentName === match.departmentName;
  const structurallyValid = Number(ruleYear) === Number(profile.entryYear) && departmentMatches;
  if (!structurallyValid) return { status: 'invalid', rule, indexEntry: match, message: '規則檔中的適用年度或系所與個人資料不一致。' };
  if (!rule.program || !Array.isArray(rule.departmentRequiredCourses)) {
    return { status: 'unavailable', rule, indexEntry: match, message: `已找到 ${cleanDepartmentName(match.departmentName)} 的 ${profile.entryYear} 學年度規則來源，但尚未整理為可自動檢核格式；結果維持待確認。` };
  }
  const sourceUncertain = /待確認|截斷/.test(rule.source?.notes ?? '') || (rule.graduationConditions ?? []).some((item) => item.needsConfirmation);
  return {
    status: sourceUncertain ? 'needs-review' : 'ready', rule, indexEntry: match,
    message: sourceUncertain ? '規則來源含待確認或截斷註記；只顯示可逐項參考的資料，不產生正式符合結論。' : '已套用核定規則版本。',
  };
}

export function evaluateProgress(profile, records, ruleState, appliedProgramProgress = [], schoolRuleState = null) {
  const completed = records.filter((record) => record.confirmed === true && record.status === '已完成');
  const inProgress = records.filter((record) => record.confirmed === true && ['修習中', '已選上'].includes(record.status));
  const uniqueCompleted = new Map();
  const duplicates = new Set();
  for (const record of completed) {
    const code = String(record.courseCode).split('-')[0].toUpperCase();
    if (uniqueCompleted.has(code)) duplicates.add(code);
    else uniqueCompleted.set(code, record);
  }
  const completedCredits = [...uniqueCompleted.values()].reduce((sum, record) => sum + Number(record.credits || 0), 0);
  const inProgressCredits = inProgress.reduce((sum, record) => sum + Number(record.credits || 0), 0);
  const programRequirements = (profile?.appliedPrograms ?? []).map((program) => {
    const programProgress = appliedProgramProgress.find((item) => item.type === program.type && item.programName === program.name);
    const matchedCredits = Number(programProgress?.completedCredits ?? 0) + Number(programProgress?.inProgressCredits ?? 0);
    const status = !programProgress?.sourcePath || (programProgress?.targetCredits > 0 && Number(programProgress.completedCredits ?? 0) >= programProgress.targetCredits)
      ? '待確認' : matchedCredits > 0 ? '修習中' : '尚缺';
    return {
      name: '課程比對摘要',
      group: program.type,
      programType: program.type,
      programTypeName: program.typeName,
      programName: program.name,
      credits: Number(programProgress?.targetCredits ?? 0),
      status,
      programProgress,
      evidence: programProgress?.message || (programProgress?.availableCourses
        ? `依學程資料中的 ${programProgress.availableCourses} 門課程課號比對修課紀錄；課程群組與特殊條件仍需人工核對。`
        : '尚未載入可供比對的學程課程課號。'),
      source: programProgress?.sourcePath || '學程規定資料未載入',
    };
  });
  const schoolRules = schoolRuleState?.rule;
  const schoolRulesApply = Boolean(schoolRules && Number(profile?.entryYear) >= Number(schoolRules.applicableAdmissionYear));
  const schoolRequirements = schoolRulesApply ? (schoolRules.requiredItems ?? []).map((item) =>
    buildSchoolRequirement(item, profile, completed, inProgress))
    : schoolRuleState?.status === 'unavailable' && Number(profile?.entryYear) >= 111 ? [{
    name: '校定共同必修規則', credits: 0, measure: '規則待載入', status: '待確認', group: 'school',
    schoolPolicy: true,
    evidence: schoolRuleState.message || '校定規則未載入，無法確認共同必修門檻。',
    source: 'Major/校定必修/共同必修_111起.json',
    sourceLink: './Major/校定必修/共同必修_111起.json',
  }] : [];
  if (!ruleState?.rule || !['ready', 'needs-review'].includes(ruleState.status)) {
    return {
      status: '待確認', completedCredits, inProgressCredits,
      requirements: [
        { name: '主系修業規則', group: 'major', credits: 0, status: '待確認', evidence: ruleState?.message ?? '主系修業規則尚未載入。', source: '適用規則版本待確認' },
        ...schoolRequirements,
        ...programRequirements,
      ],
      ruleState, message: ruleState?.message ?? '修業規則尚未載入。',
    };
  }
  const rule = ruleState.rule;
  const completedCodes = new Set(uniqueCompleted.keys());
  const currentCodes = new Set(inProgress.map((record) => String(record.courseCode).split('-')[0].toUpperCase()));
  const requirements = [];
  for (const item of rule.collegeRequiredCourses ?? []) {
    const codes = (item.components ?? []).map((component) => String(component.courseCode ?? '').toUpperCase()).filter(Boolean);
    const doneCodes = codes.filter((code) => completedCodes.has(code));
    const currentItemCodes = codes.filter((code) => currentCodes.has(code));
    const duplicate = codes.some((code) => duplicates.has(code));
    const done = codes.length > 0 && doneCodes.length === codes.length;
    const underway = !done && currentItemCodes.length > 0;
    requirements.push({
      name: item.name, credits: Number(item.credits ?? 0), code: codes.join(', '),
      status: !codes.length || duplicate ? '待確認' : done ? '已完成' : underway ? '修習中' : '尚缺',
      evidence: !codes.length ? '規則項目沒有可判讀的課號資料，需人工確認。' : duplicate ? `要求課程中有重複修課紀錄；同一課程學分只計算一次。` : done ? `所有列出的課號均已有確認紀錄：${codes.join('、')}。` : underway ? `部分要求課程為修習中／已選上：${currentItemCodes.join('、')}。未完成課程：${codes.filter((code) => !completedCodes.has(code)).join('、')}。` : `尚未找到全部已確認的要求課程：${codes.filter((code) => !completedCodes.has(code)).join('、')}。`,
      source: `${rule.source?.originalFile ?? '修業規則'}；collegeRequiredCourses`,
    });
  }
  for (const item of rule.departmentRequiredCourses ?? []) {
    const code = String(item.courseCode ?? '').toUpperCase();
    const done = completedCodes.has(code);
    const underway = !done && currentCodes.has(code);
      const duplicate = duplicates.has(code);
    requirements.push({
      name: item.name, credits: Number(item.credits ?? 0), code,
      status: duplicate ? '待確認' : done ? '已完成' : underway ? '修習中' : '尚缺',
      evidence: duplicate ? `發現重複的 ${code} 紀錄，學分只計算一次，請先檢查修課紀錄。` : done ? `已確認紀錄：${code}。符合對應系所必修課號。` : underway ? `已選上／修習中：${code}。僅顯示預計完成，不列入已完成學分。` : `尚未找到已確認的 ${code} 紀錄。`,
      source: `${rule.source?.originalFile ?? ruleState.indexEntry?.file ?? '修業規則'}；${rule.program?.title ?? rule.program?.department ?? ''}`,
    });
  }
  const minCredits = Number(rule.creditSummary?.minimumGraduationCredits ?? 0);
  if (minCredits > 0) requirements.unshift({
    name: '最低畢業學分（總學分參考）', credits: minCredits,
    status: completedCredits >= minCredits ? '已完成' : completedCredits + inProgressCredits >= minCredits ? '修習中' : '尚缺',
    evidence: `已確認已完成 ${completedCredits} 學分${inProgressCredits ? `，另有 ${inProgressCredits} 學分修習中／已選上` : ''}。總學分不代表其他必修與畢業條件已完成。`,
    source: `${rule.source?.originalFile ?? '修業規則'}；creditSummary.minimumGraduationCredits`,
  });
  if (!schoolRulesApply) for (const item of rule.commonRequirements ?? []) requirements.push({
    name: item.name, credits: Number(item.credits ?? 0), status: '待確認',
    evidence: '現有規則摘要未提供可安全自動判讀的課號或完整分配條件。',
    source: `${rule.source?.originalFile ?? '修業規則'}；commonRequirements；人工核對必要`,
  });
  requirements.push(...schoolRequirements);
  for (const item of rule.graduationConditions ?? []) if (item.needsConfirmation) requirements.push({
    name: item.name, credits: Number(item.minimumCredits ?? 0), status: '待確認',
    evidence: item.visibleDetails ?? '規則註記需人工確認，系統不推定已符合。',
    source: `${rule.source?.originalFile ?? '修業規則'}；graduationConditions；原始條件待覆核`,
  });
  requirements.push(...programRequirements);
  for (const item of requirements) item.group = item.programType || 'major';
  const status = ruleState.status === 'needs-review' || requirements.some((item) => item.status === '待確認' || item.programProgress?.needsReview) ? '待確認'
    : requirements.some((item) => ['尚缺', '修習中'].includes(item.status)) ? '尚有未完成項目' : '依已載入規則目前符合';
  return { status, completedCredits, inProgressCredits, minimumCredits: minCredits, requirements, ruleState, message: ruleState.message, duplicates: [...duplicates] };
}
