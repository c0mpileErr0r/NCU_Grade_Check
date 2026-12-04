export async function loadRuleIndex() {
  const response = await fetch('./data/requirements-index.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('修業規則索引無法載入。');
  return response.json();
}

export async function loadApplicableRules(profile, index) {
  if (!profile?.departmentId || !profile?.entryYear) return { status: 'missing-profile', rule: null, message: '請先完成系所與入學學年設定。' };
  const match = index.find((item) => Number(item.entryYear) === Number(profile.entryYear) && item.departmentId === profile.departmentId && item.programType === 'department');
  if (!match) return { status: 'missing', rule: null, message: `尚未載入 ${profile.entryYear} 入學年、${profile.departmentName || profile.departmentId} 的核定規則；不會套用其他年度資料。` };
  const response = await fetch(`./${match.file}`, { cache: 'no-store' });
  if (!response.ok) return { status: 'unavailable', rule: null, indexEntry: match, message: `規則來源 ${match.file} 無法載入。` };
  const rule = await response.json();
  const structurallyValid = Number(rule.program?.applicableAdmissionYear) === Number(profile.entryYear)
    && String(rule.program?.department ?? '').includes('企業管理');
  if (!structurallyValid) return { status: 'invalid', rule, indexEntry: match, message: '規則檔中的適用年度或系所與個人資料不一致。' };
  const sourceUncertain = /待確認|截斷/.test(rule.source?.notes ?? '') || (rule.graduationConditions ?? []).some((item) => item.needsConfirmation);
  return {
    status: sourceUncertain ? 'needs-review' : 'ready', rule, indexEntry: match,
    message: sourceUncertain ? '規則來源含待確認或截斷註記；只顯示可逐項參考的資料，不產生正式符合結論。' : '已套用核定規則版本。',
  };
}

export function evaluateProgress(profile, records, ruleState) {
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
  if (!ruleState?.rule || !['ready', 'needs-review'].includes(ruleState.status)) {
    return { status: '待確認', completedCredits, inProgressCredits, requirements: [], ruleState, message: ruleState?.message ?? '修業規則尚未載入。' };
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
  for (const item of rule.commonRequirements ?? []) requirements.push({
    name: item.name, credits: Number(item.credits ?? 0), status: '待確認',
    evidence: '現有規則摘要未提供可安全自動判讀的課號或完整分配條件。',
    source: `${rule.source?.originalFile ?? '修業規則'}；commonRequirements；人工核對必要`,
  });
  for (const item of rule.graduationConditions ?? []) if (item.needsConfirmation) requirements.push({
    name: item.name, credits: Number(item.minimumCredits ?? 0), status: '待確認',
    evidence: item.visibleDetails ?? '規則註記需人工確認，系統不推定已符合。',
    source: `${rule.source?.originalFile ?? '修業規則'}；graduationConditions；原始條件待覆核`,
  });
  for (const program of profile.appliedPrograms ?? []) requirements.push({
    name: `${program.typeName}：${program.name}`, credits: 0, status: '待確認',
    evidence: '尚未載入該學程的核定修業規則；不跨學程推定完成狀態。', source: '規則版本未載入',
  });
  const status = ruleState.status === 'needs-review' || requirements.some((item) => item.status === '待確認') ? '待確認'
    : requirements.some((item) => ['尚缺', '修習中'].includes(item.status)) ? '尚有未完成項目' : '依已載入規則目前符合';
  return { status, completedCredits, inProgressCredits, minimumCredits: minCredits, requirements, ruleState, message: ruleState.message, duplicates: [...duplicates] };
}
