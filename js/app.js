import { authService } from './auth.js';
import { demoRepository } from './data-store.js';
import { baseCourseCode, explainExclusion, groupCourseCatalog, isPlannerEligible, loadCourseData } from './course-service.js';
import { evaluateProgress, loadApplicableRules, loadRuleIndex } from './rule-service.js';
import { findFixedCourses, generateSchedules } from './planner.js';
import { parseTranscript, statusOptions, validateDraft } from './records.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const programTypes = { minor: '輔系', micro: '微學程', expertise: '領域專長', credit: '學分學程' };
const pageNames = { overview: '總覽', audit: '修業進度', planner: '排課規劃', records: '修課紀錄', profile: '個人資料' };
const weekdays = [{ id: 1, name: '一' }, { id: 2, name: '二' }, { id: 3, name: '三' }, { id: 4, name: '四' }, { id: 5, name: '五' }, { id: 6, name: '六' }, { id: 7, name: '日' }];
const periods = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C'];
const state = {
  user: null, profile: null, records: [], preferences: {}, programs: [], drafts: [],
  page: 'overview', courseData: null, courseError: '', ruleIndex: [], ruleIndexError: '', ruleState: null,
  evaluation: null, plans: null, selectedFixedIds: null, toastTimer: null,
};

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

function showApp() {
  $('#loginScreen').hidden = true;
  $('#appShell').hidden = false;
  const name = state.user?.displayName || '示範學生';
  $('#sideUserName').textContent = name;
  $('#topUserName').textContent = name;
  $('#sideAvatar').textContent = name.slice(0, 1);
  $('#topAvatar').textContent = name.slice(0, 1);
}

function showLogin() {
  $('#appShell').hidden = true;
  $('#loginScreen').hidden = false;
}

async function loadDataForUser() {
  $('#globalNoticeTitle').textContent = '載入中';
  $('#globalNoticeText').textContent = '　正在載入個人資料、開課資料與適用規則。';
  let saved = { profile: null, records: [], plannerPreferences: {} };
  let storageError = '';
  try { saved = await demoRepository.load(state.user.uid); }
  catch (error) { storageError = error.message || '個人資料儲存服務無法使用。'; }
  state.profile = saved.profile;
  state.records = (saved.records ?? []).filter((record) => record.confirmed === true);
  state.preferences = saved.plannerPreferences ?? {};
  state.courseError = storageError;
  try { state.courseData = await loadCourseData(); }
  catch (error) { state.courseData = null; state.courseError = [state.courseError, error.message].filter(Boolean).join(' '); }
  state.ruleIndexError = '';
  try { state.ruleIndex = await loadRuleIndex(); }
  catch (error) { state.ruleIndex = []; state.ruleIndexError = error.message || '修業規則索引無法載入。'; }
  await refreshRules();
  renderAll();
  if (state.courseError) {
    $('#globalNoticeTitle').textContent = '資料載入待確認';
    $('#globalNoticeText').textContent = '　開課資料未成功載入；排課結果停用，請重試。';
  } else {
    $('#globalNoticeTitle').textContent = '自助參考結果';
    $('#globalNoticeText').textContent = '　不等同校方正式畢業審定；資料不完整時會標示「待確認」。';
  }
}

async function refreshRules() {
  if (!state.profile) {
    state.ruleState = { status: 'missing-profile', rule: null, message: '請先完成系所與入學學年設定。' };
    state.evaluation = evaluateProgress(null, state.records, state.ruleState);
    return;
  }
  if (state.ruleIndexError) {
    state.ruleState = { status: 'unavailable', rule: null, message: state.ruleIndexError };
    state.evaluation = evaluateProgress(state.profile, state.records, state.ruleState);
    return;
  }
  try { state.ruleState = await loadApplicableRules(state.profile, state.ruleIndex); }
  catch (error) { state.ruleState = { status: 'unavailable', rule: null, message: error.message }; }
  state.evaluation = evaluateProgress(state.profile, state.records, state.ruleState);
}

function setPage(page) {
  if (!pageNames[page]) return;
  state.page = page;
  $$('.page-view').forEach((element) => { element.hidden = element.id !== `page-${page}`; });
  $$('.nav-item').forEach((element) => element.classList.toggle('active', element.dataset.page === page));
  $('#pageCrumb').textContent = pageNames[page];
  $('#appShell').classList.remove('menu-open');
  if (page === 'profile') renderProfileForm();
  if (page === 'records') renderRecords();
  if (page === 'audit') renderAudit();
  if (page === 'planner') renderPlanner();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function profileComplete(profile = state.profile) { return Boolean(profile?.departmentId && profile?.entryYear); }

function invalidatePlanResults() {
  state.plans = null;
  $('#planResults').hidden = true;
}

function renderOverview() {
  const records = state.records;
  const completedCredits = records.filter((record) => record.status === '已完成').reduce((sum, record) => sum + Number(record.credits || 0), 0);
  $('#statRecords').innerHTML = `${records.length} <small>筆</small>`;
  $('#statCredits').textContent = `累計 ${completedCredits} 學分`;
  $('#statAudit').textContent = state.evaluation?.status ?? '待確認';
  $('#statAuditNote').textContent = state.evaluation?.message ?? '請先完成個人資料';
  $('#overviewStatus').textContent = !profileComplete() ? '尚未建立資料' : state.evaluation?.status ?? '待確認';
  $('#overviewStatus').className = `status-pill ${state.evaluation?.status === '依已載入規則目前符合' ? 'status-success' : 'status-pending'}`;
  const steps = [
    { done: profileComplete(), title: '設定個人資料', sub: '系所、入學學年與已申請學程', page: 'profile' },
    { done: records.length > 0, title: '確認修課紀錄', sub: '只有已確認資料會用於檢核', page: 'records' },
    { done: Boolean(state.plans), title: '查看修業與排課結果', sub: '檢視進度明細或排課條件', page: 'audit' },
  ];
  const nextStepIndex = steps.findIndex((step) => !step.done);
  $('.step-indicator').textContent = `${String(nextStepIndex < 0 ? steps.length : nextStepIndex + 1).padStart(2, '0')} / ${String(steps.length).padStart(2, '0')}`;
  $('#stepList').innerHTML = steps.map((step, index) => `<div class="step-row ${step.done ? 'done' : ''}"><span class="step-num">${step.done ? '✓' : String(index + 1).padStart(2, '0')}</span><span><b>${step.title}</b><small>${step.sub}</small></span><span class="step-state">${step.done ? '已完成' : '待完成'}</span></div>`).join('');
  const next = steps.find((step) => !step.done) ?? steps[2];
  $('#continueSetup').innerHTML = `${next.page === 'profile' ? '前往個人資料' : next.page === 'records' ? '輸入修課紀錄' : '查看修業進度'} <span>→</span>`;
  $('#continueSetup').dataset.go = next.page;
  $('#overviewRuleSummary').textContent = !profileComplete() ? '完成個人資料後套用對應版本' : state.ruleState?.indexEntry?.departmentName ?? state.ruleState?.message ?? '規則資料待確認';
  $('#overviewRuleBadge').textContent = state.ruleState?.status === 'ready' ? '已載入' : '待確認';
}

function renderProfileForm() {
  $('#departmentId').value = state.profile?.departmentId ?? '';
  $('#entryYear').value = state.profile?.entryYear ? String(state.profile.entryYear) : '';
  $('#otherDepartmentName').value = state.profile?.departmentId === 'OTHER' ? state.profile.departmentName ?? '' : '';
  const other = state.profile?.departmentId === 'OTHER';
  $('#otherDepartmentName').closest('.form-field').hidden = !other;
  $('#otherDepartmentName').required = other;
  $('#otherDepartmentRequired').hidden = !other;
  state.programs = (state.profile?.appliedPrograms ?? []).map((program) => ({ ...program }));
  renderProgramRows();
  $('#profileSaveStatus').textContent = profileComplete() ? '資料已儲存' : '尚未儲存';
  $('#profileSaveStatus').className = `status-pill ${profileComplete() ? 'status-success' : 'status-pending'}`;
}

function renderProgramRows() {
  const host = $('#programList');
  if (!state.programs.length) {
    host.innerHTML = '<div class="empty-program">尚未新增學程。若有已申請學程，請新增並填入名稱。</div>';
    return;
  }
  host.innerHTML = state.programs.map((program, index) => `<div class="program-row" data-program-index="${index}"><select data-program-field="type"><option value="minor" ${program.type === 'minor' ? 'selected' : ''}>輔系</option><option value="micro" ${program.type === 'micro' ? 'selected' : ''}>微學程</option><option value="expertise" ${program.type === 'expertise' ? 'selected' : ''}>領域專長</option><option value="credit" ${program.type === 'credit' ? 'selected' : ''}>學分學程</option></select><input data-program-field="name" maxlength="80" required value="${escapeHtml(program.name ?? '')}" placeholder="學程名稱"><button type="button" class="icon-remove" data-remove-program="${index}" aria-label="移除學程">×</button></div>`).join('');
}

function renderRecords() {
  $('#savedCount').textContent = String(state.records.length);
  $('#draftCount').textContent = String(state.drafts.length);
  $('#draftSection').hidden = state.drafts.length === 0;
  $('#draftList').innerHTML = state.drafts.length ? state.drafts.map((draft) => renderDraftCard(draft)).join('') : '';
  $('#savedRecords').innerHTML = state.records.length ? state.records.slice().sort((a, b) => String(b.term).localeCompare(String(a.term))).map((record) => `<article class="saved-record-row"><b>${escapeHtml(record.courseCode)}</b><b>${escapeHtml(record.courseName)}</b><span>${escapeHtml(record.term)}</span><span>${Number(record.credits)} 學分</span><span class="record-status">${escapeHtml(record.status)}</span><button data-edit-record="${record.id}">編輯</button><button class="delete-saved" data-delete-record="${record.id}">刪除</button></article>`).join('') : '<div class="empty-records">尚無已確認紀錄。貼上修課文字並完成逐筆確認後，資料會顯示在這裡。</div>';
}

function renderDraftCard(draft) {
  const high = draft.confidence === 'high';
  return `<article class="record-card" data-draft-card="${draft.id}"><div class="record-card-header"><b>${draft.originalId ? '編輯已確認紀錄' : '辨識結果'}</b><span class="match-pill ${high ? 'match-high' : ''}">${escapeHtml(draft.parseStatus ?? '手動輸入，待確認')}</span></div><div class="record-fields"><label>課號<input data-draft-id="${draft.id}" data-field="courseCode" value="${escapeHtml(draft.courseCode)}" autocomplete="off"></label><label>課名<input data-draft-id="${draft.id}" data-field="courseName" value="${escapeHtml(draft.courseName)}"></label><label>學期<input data-draft-id="${draft.id}" data-field="term" inputmode="numeric" maxlength="4" placeholder="1152" value="${escapeHtml(draft.term)}"></label><label>學分<input data-draft-id="${draft.id}" data-field="credits" type="number" min="0" step="0.5" value="${escapeHtml(draft.credits)}"></label><label>修習狀態<select data-draft-id="${draft.id}" data-field="status">${statusOptions.map((option) => `<option ${draft.status === option ? 'selected' : ''}>${option}</option>`).join('')}</select></label></div><div class="record-actions"><button class="delete-record" data-discard-draft="${draft.id}">${draft.originalId ? '取消編輯' : '刪除此筆'}</button><button class="confirm-record" data-confirm-draft="${draft.id}">確認並儲存</button></div></article>`;
}

function renderAudit() {
  const ready = profileComplete();
  $('#auditPrerequisite').hidden = ready;
  $('#auditContent').hidden = !ready;
  if (!ready) { $('#auditStatus').textContent = '待確認'; return; }
  const evaluation = state.evaluation ?? { status: '待確認', requirements: [], message: '檢核資料尚未載入。' };
  $('#auditStatus').textContent = evaluation.status;
  $('#auditStatus').className = `status-pill ${evaluation.status === '依已載入規則目前符合' ? 'status-success' : 'status-pending'}`;
  $('#auditHeadline').textContent = evaluation.status;
  $('#auditSubhead').textContent = evaluation.message;
  const rule = state.ruleState?.rule;
  const minimum = evaluation.minimumCredits ?? Number(rule?.creditSummary?.minimumGraduationCredits ?? 0);
  $('#creditProgressLabel').textContent = `${evaluation.completedCredits ?? 0} / ${minimum || '—'} 學分`;
  $('#creditProgressBar').style.width = minimum ? `${Math.min(100, (evaluation.completedCredits ?? 0) / minimum * 100)}%` : '0%';
  $('#ruleVersionBadge').textContent = rule ? (state.ruleState.status === 'ready' ? '已載入' : '待覆核') : '待確認';
  $('#ruleVersionBadge').className = `mini-badge ${rule && state.ruleState.status === 'ready' ? 'badge-ok' : 'badge-wait'}`;
  const versionRows = [
    ['入學學年', `${state.profile.entryYear} 學年度`],
    ['系所', state.profile.departmentName || state.ruleState?.indexEntry?.departmentName || state.profile.departmentId],
    ['規則檔', state.ruleState?.indexEntry?.file ?? '尚未載入'],
    ['規則來源', rule?.source?.originalFile ?? '待提供'],
  ];
  $('#ruleVersionDetails').innerHTML = versionRows.map(([label, value]) => `<div class="rule-meta-row"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`).join('');
  $('#ruleWarningText').textContent = state.ruleState?.message ?? '規則來源或個人資料尚未完整。';
  const requirements = evaluation.requirements ?? [];
  $('#requirementCount').textContent = `${requirements.length} 項`;
  $('#requirementList').innerHTML = requirements.length ? requirements.map((item) => {
    const statusClass = item.status === '已完成' ? 'req-complete' : item.status === '修習中' ? 'req-progress' : item.status === '尚缺' ? 'req-missing' : 'req-pending';
    return `<details class="requirement-item"><summary class="requirement-head"><span class="requirement-status ${statusClass}">${escapeHtml(item.status)}</span><strong>${escapeHtml(item.name)}</strong><span class="req-credit">${item.credits ? `${Number(item.credits)} 學分` : '—'}</span><span class="req-chevron">⌄</span></summary><div class="requirement-body"><div><b>計算依據：</b>${escapeHtml(item.evidence)}</div><div><b>規則來源：</b>${escapeHtml(item.source)}</div></div></details>`;
  }).join('') : '<div class="empty-records">目前沒有可檢核的規則項目；請查看待確認原因。</div>';
}

function renderAvoidGrid() {
  const host = $('#avoidGrid');
  const selected = new Set(state.preferences['1152']?.avoidSlots ?? []);
  host.innerHTML = `<div class="avoid-period-label">節次／星期</div>${weekdays.map((day) => `<div class="avoid-period-label">${day.name}</div>`).join('')}` + periods.map((period) => `<div class="avoid-period-label">${period}</div>${weekdays.map((day) => { const key = `${day.id}:${period}`; return `<button type="button" class="avoid-cell ${selected.has(key) ? 'selected' : ''}" data-slot="${key}" aria-pressed="${selected.has(key)}" aria-label="星期${day.name}第${period}節${selected.has(key) ? '，已避開' : ''}"></button>`; }).join('')}`).join('');
}

function renderFixedList() {
  if (!state.courseData) { $('#fixedList').innerHTML = '<div class="fixed-empty">課程資料未載入，無法確認固定時段。</div>'; return { issues: [] }; }
  const prefs = state.preferences['1152'] ?? {};
  const records = state.records.filter((record) => record.confirmed && record.term === '1152' && ['已選上', '修習中'].includes(record.status));
  const selectedIds = Array.isArray(prefs.fixedRecordIds) ? prefs.fixedRecordIds : records.map((record) => record.id);
  state.selectedFixedIds = selectedIds;
  const result = findFixedCourses(state.records, state.courseData.offerings, '1152', selectedIds);
  $('#fixedCount').textContent = `${result.fixed.length} 門`;
  $('#fixedList').innerHTML = records.length ? records.map((record) => {
    const code = record.courseCode.toUpperCase();
    const match = state.courseData.offerings.find((course) => course.courseCode.toUpperCase() === code);
    const checked = selectedIds.includes(record.id);
    return `<label class="fixed-row"><input type="checkbox" data-fixed-id="${record.id}" ${checked ? 'checked' : ''}><b>${escapeHtml(record.courseCode)} · ${escapeHtml(record.courseName)}</b><small>${match?.meetingSlots?.map((slot) => `${weekdays.find((day) => day.id === slot.weekday)?.name ?? '?'}${slot.periods.join('')}`).join('、') ?? '時段待確認'}</small></label>`;
  }).join('') : '<div class="fixed-empty">沒有 1152 學期已選上或修習中的已確認紀錄。</div>';
  if (result.issues.length) $('#plannerSaveNote').textContent = result.issues.join(' ');
  else $('#plannerSaveNote').textContent = '條件會儲存在目前瀏覽器。';
  return result;
}

function renderPlanner() {
  $('#planResults').hidden = true;
  const preferences = state.preferences['1152'] ?? { creditLimit: 18, avoidSlots: [] };
  $('#creditLimit').value = preferences.creditLimit ?? 18;
  if (!state.courseData) {
    $('#retryCourseData').hidden = false;
    $('#eligibleCount').textContent = '—'; $('#notOpenCount').textContent = '—'; $('#uncertainCount').textContent = '—';
    $('#courseDataMessage').textContent = state.courseError || '課程資料無法載入。';
    $('#courseDataMessage').hidden = false;
  } else {
    $('#retryCourseData').hidden = true;
    $('#courseDataMessage').hidden = true;
    const courses = state.courseData.offerings;
    $('#eligibleCount').textContent = String(courses.filter(isPlannerEligible).length);
    $('#notOpenCount').textContent = String(courses.filter((course) => course.offeringStatus === '不開放初選').length);
    $('#uncertainCount').textContent = String(courses.filter((course) => course.timeStatus !== '可解析' || course.distributionStatus === '待確認' || course.offeringStatus === '開課狀態待確認').length);
  }
  renderAvoidGrid();
  renderFixedList();
  if (state.plans) renderPlanResult();
}

function renderWeekGrid(courses) {
  const displayPeriods = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C'];
  const cells = new Map();
  courses.forEach((course, index) => (course.meetingSlots ?? []).forEach((meeting) => (meeting.periods ?? []).forEach((period) => {
    const key = `${meeting.weekday}:${period}`;
    cells.set(key, { course, index });
  })));
  let html = '<div class="week-head"></div>' + weekdays.map((day) => `<div class="week-head">週${day.name}</div>`).join('');
  displayPeriods.forEach((period) => {
    html += `<div class="week-time">${period}</div>`;
    weekdays.forEach((day) => {
      const cell = cells.get(`${day.id}:${period}`);
      html += `<div class="week-slot">${cell ? `<div class="week-event tone-${cell.index % 4}">${escapeHtml(cell.course.courseCode)}</div>` : ''}</div>`;
    });
  });
  return html;
}

function renderPlanResult() {
  $('#planResults').hidden = false;
  const result = state.plans;
  $('#planCount').textContent = `${result.plans.length} 組`;
  $('#planResultCaption').textContent = `${result.plans.length ? '依必修涵蓋數及限制排序。' : '目前資料與條件下沒有可輸出的組合。'} 資料版本：1152-2026-12-02。`;
  $('#excludedCount').textContent = `${result.excluded.length} 班`;
  if (!result.plans.length) {
    const summary = new Map();
    for (const item of result.excluded) for (const reason of item.reasons) summary.set(reason, (summary.get(reason) ?? 0) + 1);
    const reasonRows = [...summary.entries()].map(([reason, count]) => `<li>${escapeHtml(reason)}：${count} 班</li>`).join('');
    const messages = [...result.warnings];
    if (state.courseError) messages.unshift(state.courseError);
    $('#planList').innerHTML = `<div class="plan-empty"><div class="plan-empty-icon">!</div><h3>${messages.some((message) => message.includes('超過')) ? '目前固定課程超過學分上限' : '目前沒有可行排課組合'}</h3><p>${escapeHtml(messages.join(' ') || '資料中的班次未符合自動排課條件；系統不會把未確認班次當成可選課程。')}</p>${reasonRows ? `<ul>${reasonRows}</ul>` : ''}<p>你可以調整學分上限或避開時段，再重新計算。名額與選課資格請以校方系統為準。</p></div>`;
  } else {
    $('#planList').innerHTML = result.plans.map((plan, index) => `<article class="plan-card"><div class="plan-card-head"><h3>建議組合 ${index + 1}</h3><span class="mini-badge badge-ok">涵蓋 ${plan.requiredCovered} 項主系必修</span></div><div class="plan-card-meta"><span>總學分 <b>${plan.credits}</b></span><span>課程 <b>${plan.courses.length}</b> 門</span><span>資料擷取日 <b>2026-12-02</b></span></div><div class="week-grid">${renderWeekGrid(plan.courses)}</div><div class="plan-courses">${plan.courses.map((course) => `<div class="plan-course"><b>${escapeHtml(course.courseCode)} · ${escapeHtml(course.courseNameZh)}</b><span>${escapeHtml(course.credits)} 學分 · ${course.meetingSlots.map((slot) => `週${weekdays.find((day) => day.id === slot.weekday)?.name ?? '?'} ${slot.periods.join('')}`).join('、')}</span><span>${escapeHtml(course.sourceFile)} · ${escapeHtml(course.retrievedAt)} ${/^https:\/\/cis\.ncu\.edu\.tw\/Course\//.test(course.sourceUrl) ? `<a href="${escapeHtml(course.sourceUrl)}" target="_blank" rel="noopener noreferrer">來源頁 ↗</a>` : ""}</span></div>`).join('')}</div><div class="plan-actions"><button data-copy-plan="${index}">複製課號／班次</button><a class="external-selection-link" href="https://course.ncu.edu.tw/" target="_blank" rel="noopener noreferrer">前往校方選課系統 ↗</a></div></article>`).join('');
  }
  const preview = result.excluded.slice(0, 50);
  $('#excludedList').innerHTML = preview.map(({ course, reasons }) => `<div class="excluded-row"><b>${escapeHtml(course.courseCode)}</b><span>${escapeHtml(course.courseNameZh)}</span><span>${escapeHtml(reasons.join('、'))}</span></div>`).join('') + (result.excluded.length > preview.length ? `<div class="excluded-row"><b>其餘 ${result.excluded.length - preview.length} 班</b><span>已省略預覽；共 ${result.excluded.length} 班</span><span>依相同規則排除</span></div>` : '');
}

function openConfirmDialog(title, message, confirmText = '確認刪除') {
  return new Promise((resolve) => {
    const dialog = $('#confirmDialog');
    $('#dialogTitle').textContent = title;
    $('#dialogMessage').textContent = message;
    $('#dialogConfirm').textContent = confirmText;
    const done = () => resolve(dialog.returnValue === 'confirm');
    dialog.addEventListener('close', done, { once: true });
    dialog.showModal();
  });
}

async function savePlannerPreferences(showMessage = false) {
  if (!state.user) return;
  const old = state.preferences['1152'] ?? {};
  const creditLimit = Number($('#creditLimit').value);
  const avoidSlots = [...$$('.avoid-cell.selected')].map((button) => button.dataset.slot);
  const fixedRecordIds = [...$$('[data-fixed-id]:checked')].map((input) => input.dataset.fixedId);
  const preferences = { ...old, creditLimit, avoidSlots, fixedRecordIds, updatedAt: new Date().toISOString() };
  state.preferences['1152'] = preferences;
  await demoRepository.savePlannerPreferences(state.user.uid, '1152', preferences);
  invalidatePlanResults();
  if (showMessage) notify('排課條件已儲存');
}

async function persistRecords(records) {
  state.records = records;
  invalidatePlanResults();
  await demoRepository.saveRecords(state.user.uid, state.records);
  await refreshRules();
  renderRecords(); renderAudit(); renderOverview();
}

function draftFromRecord(record) {
  return { id: `edit-${record.id}`, originalId: record.id, courseCode: record.courseCode, courseName: record.courseName, term: record.term, credits: record.credits, status: record.status, parseStatus: '請檢查修正內容後重新確認', confidence: 'low' };
}

async function confirmDraft(draft, allDrafts = state.drafts) {
  const errors = validateDraft(draft, state.records, allDrafts);
  if (errors.length) { notify(errors[0]); return false; }
  const now = new Date().toISOString();
  const record = {
    id: draft.originalId ?? (crypto.randomUUID?.() ?? `record-${Date.now()}-${Math.random().toString(16).slice(2)}`),
    courseCode: draft.courseCode.trim().toUpperCase(), courseName: draft.courseName.trim(), term: String(draft.term),
    credits: Number(draft.credits), status: draft.status, confirmed: true,
    parseStatus: '已由學生確認', confirmedAt: draft.originalId ? state.records.find((item) => item.id === draft.originalId)?.confirmedAt ?? now : now,
    sourceType: 'manual-text', updatedAt: now,
  };
  const records = state.records.filter((item) => item.id !== draft.originalId);
  records.push(record);
  state.drafts = state.drafts.filter((item) => item.id !== draft.id);
  await persistRecords(records);
  notify('修課紀錄已確認並儲存');
  return true;
}

async function parsePastedRecords() {
  const text = $('#transcriptInput').value.trim();
  if (!text) { notify('請先貼上修課紀錄文字'); return; }
  if (!state.courseData) { notify('課程資料尚未載入，請重試'); return; }
  const parsed = parseTranscript(text, state.courseData.offerings, state.records);
  state.drafts = [...state.drafts, ...parsed];
  $('#transcriptInput').value = '';
  $('#parseMessage').hidden = false;
  $('#parseMessage').textContent = parsed.length ? `辨識到 ${parsed.length} 筆候選紀錄。請逐筆核對課號、學期、學分與狀態；辨識結果不會自動儲存。` : '沒有找到可辨識的課號。請使用課號逐列輸入後再試一次。';
  renderRecords();
}

async function generatePlans() {
  if (!state.courseData) { notify('開課資料未載入，請使用「重試」'); return; }
  const limit = Number($('#creditLimit').value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) { notify('學分上限請設定為 1 至 30 的正整數'); $('#creditLimit').focus(); return; }
  await savePlannerPreferences(false);
  const preferences = state.preferences['1152'];
  const fixedResult = findFixedCourses(state.records, state.courseData.offerings, '1152', preferences.fixedRecordIds);
  const activeRecordCodes = new Set(state.records.filter((record) => record.confirmed && ['已完成', '修習中', '已選上'].includes(record.status)).map((record) => baseCourseCode(record.courseCode)));
  const required = (state.ruleState?.rule?.departmentRequiredCourses ?? []).map((item) => item.courseCode).filter((code) => !activeRecordCodes.has(baseCourseCode(code)));
  const excludedCourseCodes = state.records.filter((record) => record.confirmed && record.status !== '待確認').map((record) => record.courseCode);
  const result = generateSchedules({
    offerings: state.courseData.offerings, fixedCourses: fixedResult.fixed,
    avoidSlots: preferences.avoidSlots ?? [], creditLimit: limit,
    requiredCourseCodes: required, excludeCourseCodes: excludedCourseCodes, maxResults: 5,
  });
  result.warnings.unshift(...fixedResult.issues);
  if (!profileComplete()) result.warnings.unshift('尚未完成個人資料；本次無法依系所規則安排主系必修。');
  if (state.ruleState?.status === 'missing' || state.ruleState?.status === 'unavailable') result.warnings.unshift(state.ruleState.message);
  state.plans = result;
  renderPlanResult();
  $('#planResults').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (result.plans.length) notify(`已產生 ${result.plans.length} 組排課參考`);
}

async function copyPlan(index) {
  const plan = state.plans?.plans[index];
  if (!plan) return;
  const text = plan.courses.map((course) => `${course.courseCode} ${course.courseNameZh}`).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    notify('課號與班次已複製');
  } catch {
    const temporary = document.createElement('textarea');
    temporary.value = text; document.body.append(temporary); temporary.select();
    const copied = document.execCommand('copy'); temporary.remove();
    notify(copied ? '課號與班次已複製' : '複製失敗，請手動選取課號');
  }
}

async function handleClick(event) {
  const nav = event.target.closest('[data-page]');
  if (nav) { setPage(nav.dataset.page); return; }
  const go = event.target.closest('[data-go]');
  if (go) { setPage(go.dataset.go); return; }
  const quick = event.target.closest('[data-go]');
  if (quick) { setPage(quick.dataset.go); return; }
  if (event.target.closest('#topProfile')) { setPage('profile'); return; }
  if (event.target.closest('#sideSignOut')) { await authService.signOut(); state.user = null; showLogin(); return; }
  if (event.target.closest('#mobileMenu')) { $('#appShell').classList.toggle('menu-open'); return; }
  if (event.target.closest('#addProgram')) { state.programs.push({ type: 'minor', name: '' }); renderProgramRows(); return; }
  const removeProgram = event.target.closest('[data-remove-program]');
  if (removeProgram) { state.programs.splice(Number(removeProgram.dataset.removeProgram), 1); renderProgramRows(); return; }
  if (event.target.closest('#parseButton')) { await parsePastedRecords(); return; }
  if (event.target.closest('#clearPaste')) { $('#transcriptInput').value = ''; return; }
  if (event.target.closest('#confirmAll')) {
    let saved = 0;
    for (const draft of [...state.drafts]) if (await confirmDraft(draft, state.drafts)) saved += 1;
    notify(saved ? `已確認 ${saved} 筆紀錄` : '沒有可確認的紀錄，請修正待確認欄位');
    return;
  }
  const confirmRecord = event.target.closest('[data-confirm-draft]');
  if (confirmRecord) { const draft = state.drafts.find((item) => item.id === confirmRecord.dataset.confirmDraft); if (draft) await confirmDraft(draft); return; }
  const discardDraft = event.target.closest('[data-discard-draft]');
  if (discardDraft) { state.drafts = state.drafts.filter((item) => item.id !== discardDraft.dataset.discardDraft); renderRecords(); return; }
  const editRecord = event.target.closest('[data-edit-record]');
  if (editRecord) { const record = state.records.find((item) => item.id === editRecord.dataset.editRecord); if (record) { state.drafts.push(draftFromRecord(record)); renderRecords(); $('#draftSection').scrollIntoView({ behavior: 'smooth', block: 'start' }); } return; }
  const deleteRecord = event.target.closest('[data-delete-record]');
  if (deleteRecord) {
    const record = state.records.find((item) => item.id === deleteRecord.dataset.deleteRecord);
    if (record && await openConfirmDialog('刪除此筆修課紀錄', `確定刪除 ${record.courseCode} ${record.courseName}？此操作無法復原。`)) await persistRecords(state.records.filter((item) => item.id !== record.id));
    return;
  }
  const avoid = event.target.closest('[data-slot]');
  if (avoid) { avoid.classList.toggle('selected'); avoid.setAttribute('aria-pressed', avoid.classList.contains('selected')); await savePlannerPreferences(); state.plans = null; return; }
  if (event.target.closest('#clearAvoid')) { $$('.avoid-cell').forEach((button) => { button.classList.remove('selected'); button.setAttribute('aria-pressed', 'false'); }); await savePlannerPreferences(); invalidatePlanResults(); return; }
  if (event.target.closest('#generatePlans')) { await generatePlans(); return; }
  if (event.target.closest('#retryCourseData')) { await loadDataForUser(); notify(state.courseData ? '開課資料已重新載入' : '開課資料仍無法載入'); return; }
  const copyButton = event.target.closest('[data-copy-plan]');
  if (copyButton) { await copyPlan(Number(copyButton.dataset.copyPlan)); return; }
  if (event.target.closest('#deleteData')) {
    const confirmed = await openConfirmDialog('刪除我的個人資料', '將刪除你的個人資料、已確認修課紀錄與排課偏好，且無法復原。課程和規則資料不受影響。', '確認刪除');
    if (confirmed) { await demoRepository.deletePersonalData(state.user.uid); state.profile = null; state.records = []; state.preferences = {}; state.drafts = []; state.plans = null; await refreshRules(); renderAll(); notify('個人資料已刪除'); }
  }
}

function updateDraftField(event) {
  const input = event.target.closest('[data-draft-id][data-field]');
  if (!input) return;
  const draft = state.drafts.find((item) => item.id === input.dataset.draftId);
  if (draft) {
    draft[input.dataset.field] = input.value;
    if (input.dataset.field === 'courseCode') {
      const matches = state.courseData?.offerings.filter((course) => baseCourseCode(course.courseCode) === baseCourseCode(input.value)) ?? [];
      const exact = matches.filter((course) => course.courseCode.toUpperCase() === input.value.trim().toUpperCase());
      draft.parseStatus = exact.length === 1 ? '課號精確且唯一，仍須確認' : matches.length ? '課號已配對，仍須確認' : '未知課號，請修正';
      draft.confidence = exact.length === 1 ? 'high' : matches.length ? 'medium' : 'low';
      if (matches.length && new Set(matches.map((course) => course.courseNameZh)).size === 1) draft.courseName = matches[0].courseNameZh;
    }
  }
}

async function handleChange(event) {
  const programField = event.target.closest('[data-program-field]');
  if (programField) {
    const row = programField.closest('[data-program-index]');
    if (row) state.programs[Number(row.dataset.programIndex)][programField.dataset.programField] = programField.value;
  }
  if (event.target.id === 'departmentId') {
    const other = event.target.value === 'OTHER';
    $('#otherDepartmentName').closest('.form-field').hidden = !other;
    $('#otherDepartmentName').required = other;
    $('#otherDepartmentRequired').hidden = !other;
  }
  if (event.target.matches('[data-fixed-id]')) {
    const ids = [...$$('[data-fixed-id]:checked')].map((input) => input.dataset.fixedId);
    state.preferences['1152'] = { ...(state.preferences['1152'] ?? {}), fixedRecordIds: ids };
    await savePlannerPreferences();
    invalidatePlanResults();
    renderFixedList();
  }
  if (event.target.id === 'creditLimit') { await savePlannerPreferences(); invalidatePlanResults(); }
}

async function handleProfileSubmit(event) {
  event.preventDefault();
  const departmentId = $('#departmentId').value;
  const entryYear = Number($('#entryYear').value);
  if (!departmentId || ![112, 113, 114, 115].includes(entryYear)) { notify('請選擇系所與入學學年'); return; }
  const departmentName = departmentId === 'BA' ? '企業管理學系' : $('#otherDepartmentName').value.trim();
  if (departmentId === 'OTHER' && !departmentName) { notify('請填寫系所名稱'); $('#otherDepartmentName').focus(); return; }
  const appliedPrograms = state.programs.map((program) => ({ type: program.type, typeName: programTypes[program.type] ?? '學程', name: String(program.name ?? '').trim() }));
  if (appliedPrograms.some((program) => !program.name)) { notify('請補齊已申請學程名稱，或移除空白欄位'); return; }
  const updated = { departmentId, departmentName, entryYear, appliedPrograms, updatedAt: new Date().toISOString() };
  try {
    await demoRepository.saveProfile(state.user.uid, updated);
    state.profile = updated;
    invalidatePlanResults();
    await refreshRules();
    renderAll();
    notify('個人資料已儲存');
  } catch { notify('資料儲存失敗，請稍後重試'); }
}

function renderAll() {
  renderProfileForm();
  renderOverview();
  renderRecords();
  renderAudit();
  renderPlanner();
}

document.addEventListener('click', (event) => { handleClick(event).catch((error) => { console.error(error); notify('操作失敗，請重試'); }); });
document.addEventListener('input', updateDraftField);
document.addEventListener('change', (event) => { handleChange(event).catch((error) => { console.error(error); notify('設定儲存失敗'); }); });
$('#profileForm').addEventListener('submit', handleProfileSubmit);
$('#signInButton').addEventListener('click', async () => {
  try { state.user = await authService.signIn(); showApp(); await loadDataForUser(); notify('已以模擬 Google 帳號登入'); }
  catch { notify('登入失敗，請重試'); }
});
$('#continueSetup').addEventListener('click', (event) => { const page = event.currentTarget.dataset.go || 'profile'; setPage(page); });

state.user = authService.currentUser();
if (state.user) { showApp(); loadDataForUser().catch((error) => { console.error(error); notify('載入個人資料時發生錯誤'); }); }
else showLogin();
