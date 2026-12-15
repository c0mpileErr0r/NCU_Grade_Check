import { authService } from './auth.js';
import { demoRepository } from './data-store.js?v=cloud-user-data-3';
import { baseCourseCode, isPlannerEligible, loadCourseData } from './course-service.js?v=distribution-eligibility-1';
import { evaluateProgress, loadApplicableRules, loadMajorDepartmentIndex, loadRuleIndex, requiredCoursesForTerm } from './rule-service.js?v=major-departments-on-demand-1';
import { findFixedCourses, formatMeetingTime, generateSchedules, offeringsForRequiredCourse } from './planner.js?v=planner-physical-education-1';
import { evaluateDistributionEligibility } from './distribution-service.js?v=distribution-eligibility-1';
import { parseTranscript, statusFromScore, statusOptions, validateRecord } from './records.js?v=tsv-6';
import { buildDepartmentOptions, cleanDepartmentName, parseDepartmentSelection, requiresClassSection, standardizeDepartmentSuffix } from './profile-options.js?v=department-name-1';
import { loadProgramOptions } from './program-service.js';
import { loadAppliedProgramProgress } from './program-rules.js?v=applied-program-progress-3';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const programTypes = { minor: '輔系', micro: '微學程', expertise: '領域專長', credit: '學分學程' };
const pageNames = { overview: '總覽', audit: '修業進度', planner: '排課規劃', records: '修課紀錄', profile: '個人資料' };
const supportedEntryYears = [112, 113, 114, 115];
const weekdays = [{ id: 1, name: '一' }, { id: 2, name: '二' }, { id: 3, name: '三' }, { id: 4, name: '四' }, { id: 5, name: '五' }, { id: 6, name: '六' }, { id: 7, name: '日' }];
const timetableWeekdays = weekdays.filter((day) => day.id <= 5);
const periods = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C'];
const state = {
  user: null, profile: null, records: [], recordBook: null, importPreview: null, recordEditor: null, cloudRecordsConfigured: false, cloudRecordsSyncing: false, cloudRecordsSyncPending: false, cloudRecordsError: '', cloudDataError: '', preferences: {}, programs: [],
  programOptions: { minor: [], micro: [], expertise: [], credit: [] },
  page: 'overview', courseData: null, courseError: '', ruleIndex: [], ruleIndexError: '', ruleState: null,
  majorDepartmentsByYear: {}, majorDepartmentErrors: {}, majorDepartmentLoads: new Map(),
  evaluation: null, plans: null, selectedFixedIds: null, toastTimer: null,
  programProgress: [],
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
  $('#storageMode').textContent = state.user?.provider === 'google' ? 'Google 帳號登入' : '示範登入模式';
}

function showLogin() {
  $('#appShell').hidden = true;
  $('#loginScreen').hidden = false;
}

function renderStorageMode() {
  $('#storageMode').textContent = state.cloudDataError || state.cloudRecordsError
    ? '此瀏覽器已儲存・雲端待同步'
    : state.cloudRecordsSyncing ? '此瀏覽器已儲存・雲端同步中'
    : state.cloudRecordsConfigured ? '個人資料、修課紀錄與排課偏好可同步雲端' : '資料儲存在此瀏覽器';
}

async function loadDataForUser() {
  $('#globalNoticeTitle').textContent = '載入中';
  $('#globalNoticeText').textContent = '　正在載入個人資料、開課資料與適用規則。';
  let saved = { profile: null, records: [], plannerPreferences: {} };
  let storageError = '';
  try { saved = await demoRepository.load(state.user.uid); }
  catch (error) { storageError = error.message || '個人資料儲存服務無法使用。'; }
  state.profile = saved.profile;
  state.records = (saved.records ?? []).map((record) => ({ ...record, confirmed: record.confirmed === true }));
  state.recordBook = saved.recordBook ?? null;
  state.cloudRecordsConfigured = saved.cloudConfigured === true;
  state.cloudRecordsSyncing = false;
  state.cloudRecordsSyncPending = saved.cloudSyncPending === true;
  state.cloudRecordsError = saved.cloudError ?? '';
  state.cloudDataError = saved.cloudDataError ?? '';
  renderStorageMode();
  state.preferences = saved.plannerPreferences ?? {};
  state.courseError = storageError;
  state.ruleIndexError = '';
  try { state.ruleIndex = await loadRuleIndex(); }
  catch (error) { state.ruleIndex = []; state.ruleIndexError = error.message || '修業規則索引無法載入。'; }
  renderProfileForm();
  try { state.programOptions = await loadProgramOptions(); }
  catch (error) { console.error(error); state.programOptions = { minor: [], micro: [], expertise: [], credit: [] }; }
  try { state.courseData = await loadCourseData(); }
  catch (error) { state.courseData = null; state.courseError = [state.courseError, error.message].filter(Boolean).join(' '); }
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
  state.programProgress = await loadAppliedProgramProgress(state.profile?.appliedPrograms ?? [], state.records);
  if (!state.profile) {
    state.ruleState = { status: 'missing-profile', rule: null, message: '請先完成系所與入學學年設定。' };
    state.evaluation = evaluateProgress(null, state.records, state.ruleState, state.programProgress);
    return;
  }
  if (state.ruleIndexError) {
    state.ruleState = { status: 'unavailable', rule: null, message: state.ruleIndexError };
    state.evaluation = evaluateProgress(state.profile, state.records, state.ruleState, state.programProgress);
    return;
  }
  try { state.ruleState = await loadApplicableRules(state.profile, state.ruleIndex); }
  catch (error) { state.ruleState = { status: 'unavailable', rule: null, message: error.message }; }
  state.evaluation = evaluateProgress(state.profile, state.records, state.ruleState, state.programProgress);
}

function setPage(page) {
  if (!pageNames[page]) return;
  state.page = page;
  $$('.page-view').forEach((element) => { element.hidden = element.id !== `page-${page}`; });
  $$('.nav-item').forEach((element) => element.classList.toggle('active', element.dataset.page === page));
  $('#pageCrumb').textContent = pageNames[page];
  $('#appShell').classList.remove('menu-open');
  if (page === 'profile') {
    renderProfileForm();
    const entryYear = $('#entryYear').value;
    if (entryYear) {
      void loadMajorDepartmentsForYear(entryYear).then(() => {
        if (state.page === 'profile' && $('#entryYear').value === entryYear) renderProfileForm();
      }).catch(() => {
        if (state.page === 'profile' && $('#entryYear').value === entryYear) renderProfileForm();
      });
    }
  }
  if (page === 'records') renderRecords();
  if (page === 'audit') renderAudit();
  if (page === 'planner') renderPlanner();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function profileComplete(profile = state.profile) { return Boolean(profile?.departmentId && profile?.entryYear && (!requiresClassSection(profile.departmentId) || profile.classSection)); }

function plannerProfileCheck(term = $('#plannerTerm')?.value || '1152') {
  const profile = state.profile;
  const academicYear = Number(String(term).slice(0, 3));
  const grade = academicYear - Number(profile?.entryYear) + 1;
  const classRequired = requiresClassSection(profile?.departmentId);
  const classLabel = profile?.classSection ? `${profile.classSection} 班` : !profile?.departmentId ? '班別未確認' : classRequired ? '班別未設定' : '此系規則未區分班別';
  const departmentLabel = profile?.departmentName || profile?.departmentId || '系所未設定';
  const ruleReady = Boolean(state.ruleState?.rule && ['ready', 'needs-review'].includes(state.ruleState.status));
  const gradeReady = Number.isInteger(grade) && grade >= 1 && grade <= 6;
  let message = '';
  if (!profileComplete(profile)) message = '請先確認個人資料中的學系、入學學年與適用班別。';
  else if (!gradeReady) message = '依目前入學學年與規劃學期無法確認年級。';
  else if (!ruleReady) message = state.ruleState?.message || '尚無可用的系所修業規則，無法確認系定必修。';
  return {
    ready: profileComplete(profile) && gradeReady && ruleReady,
    entryYear: Number.isFinite(Number(profile?.entryYear)) ? Number(profile.entryYear) : null,
    grade: gradeReady ? grade : null,
    departmentLabel,
    classLabel,
    message,
  };
}

function getDistributionContext(term = $('#plannerTerm')?.value || '1152') {
  const profile = state.profile ?? {};
  const departmentName = cleanDepartmentName(profile.departmentName || profile.departmentId || '');
  const file = String(state.ruleState?.indexEntry?.file ?? '');
  const studyLevel = /博士/.test(profile.departmentName ?? '') ? '博士班'
    : /碩士在職專班/.test(profile.departmentName ?? '') ? '碩士在職專班'
      : /碩士/.test(profile.departmentName ?? '') ? '碩士班'
        : file.startsWith('Major/') ? '學士班' : '';
  const grade = Number(term.slice(0, 3)) - Number(profile.entryYear) + 1;
  return {
    departmentName,
    studyLevel,
    grade: Number.isInteger(grade) && grade > 0 ? grade : null,
    classSection: profile.classSection || '',
    collegeName: profile.collegeName || '',
    appliedPrograms: profile.appliedPrograms ?? [],
    records: state.records,
  };
}

function formatCount(value) { return Number(value ?? 0).toLocaleString('zh-TW'); }

function indexedEntryYears() {
  return [...new Set(state.ruleIndex.map((entry) => Number(entry.entryYear)).filter(Number.isFinite))].sort((a, b) => a - b);
}

function selectableEntryYears() {
  return [...new Set([...supportedEntryYears, ...indexedEntryYears()])].sort((a, b) => a - b);
}

function indexedDepartments(entryYear = '') {
  return state.majorDepartmentsByYear[String(entryYear)] ?? [];
}

async function loadMajorDepartmentsForYear(entryYear) {
  const year = String(entryYear);
  if (!/^\d{3}$/.test(year)) throw new Error('請先選擇有效的入學學年。');
  if (Object.hasOwn(state.majorDepartmentsByYear, year)) return state.majorDepartmentsByYear[year];
  if (state.majorDepartmentLoads.has(year)) return state.majorDepartmentLoads.get(year);

  delete state.majorDepartmentErrors[year];
  const load = loadMajorDepartmentIndex(year)
    .then((index) => {
      const options = buildDepartmentOptions(index, year);
      state.majorDepartmentsByYear[year] = options;
      delete state.majorDepartmentErrors[year];
      return options;
    })
    .catch((error) => {
      state.majorDepartmentErrors[year] = error.message || `${year} 學年度的 Major 系所清單無法載入。`;
      throw error;
    })
    .finally(() => state.majorDepartmentLoads.delete(year));
  state.majorDepartmentLoads.set(year, load);
  return load;
}

function departmentHint(entryYear) {
  if (!entryYear) return '請先選擇入學學年，系統會從 Major 載入該年度系所。';
  const year = String(entryYear);
  if (state.majorDepartmentErrors[year]) return state.majorDepartmentErrors[year];
  if (!Object.hasOwn(state.majorDepartmentsByYear, year)) return `正在從 Major/${year} 載入系所資料。`;
  return `${formatCount(indexedDepartments(year).length)} 個系所／班別選項依 ${year} 學年度 Major 資料整理；系名僅顯示中文。`;
}

function renderEntryYearOptions(selectedYear = '') {
  const years = selectableEntryYears();
  const selected = Number(selectedYear);
  if (selected && !years.includes(selected)) years.unshift(selected);
  $('#entryYear').innerHTML = '<option value="">請選擇入學學年</option>' + years
    .map((year) => `<option value="${year}">${year} 學年度</option>`).join('');
  $('#entryYear').value = selectedYear ? String(selectedYear) : '';
}

function renderDepartmentOptions(selectedDepartment = '', entryYear = '', loading = false) {
  const departments = entryYear ? indexedDepartments(entryYear) : [];
  const placeholder = loading ? '正在載入 Major 系所…' : entryYear ? '請選擇系所' : '請先選擇入學學年';
  const options = departments.map(({ value, label }) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`);
  options.push('<option value="OTHER">其他系所（規則待匯入）</option>');
  $('#departmentId').innerHTML = `<option value="">${placeholder}</option>${options.join('')}`;
  $('#departmentId').disabled = loading;
  const available = departments.some(({ value }) => value === selectedDepartment);
  $('#departmentId').value = selectedDepartment === 'OTHER' || available ? selectedDepartment : '';
}

function invalidatePlanResults() {
  state.plans = null;
  $('#planResults').hidden = true;
}

function renderOverview() {
  const records = state.records;
  const completedCredits = records.filter((record) => record.status === '已完成').reduce((sum, record) => sum + Number(record.credits || 0), 0);
  const courseData = state.courseData;
  $('#overviewCourseCount').innerHTML = `${courseData ? formatCount(courseData.offerings.length) : '—'} <small>班</small>`;
  $('#overviewCourseDate').textContent = courseData ? `1152 學期 · 擷取於 ${courseData.retrievedAt}` : '1152 學期 · 資料未載入';
  $('#overviewCourseSource').textContent = courseData ? `${formatCount(courseData.files.length)} 份來源檔 · ${formatCount(courseData.offerings.length)} 班次` : '來源檔與班次資料未載入';
  $('#statRecords').innerHTML = `${records.length} <small>筆</small>`;
  $('#statCredits').textContent = `累計 ${completedCredits} 學分`;
  $('#statAudit').textContent = state.evaluation?.status ?? '待確認';
  $('#statAuditNote').textContent = state.evaluation?.message ?? '請先完成個人資料';
  $('#overviewStatus').textContent = !profileComplete() ? '尚未建立資料' : state.evaluation?.status ?? '待確認';
  $('#overviewStatus').className = `status-pill ${state.evaluation?.status === '依已載入規則目前符合' ? 'status-success' : 'status-pending'}`;
  const steps = [
    { done: profileComplete(), title: '設定個人資料', sub: '系所、入學學年與已申請學程', page: 'profile' },
    { done: records.some((record) => record.confirmed), title: '匯入修課紀錄', sub: '辨識完整的資料會自動納入檢核', page: 'records' },
    { done: Boolean(state.plans), title: '查看修業與排課結果', sub: '檢視進度明細或排課條件', page: 'audit' },
  ];
  const nextStepIndex = steps.findIndex((step) => !step.done);
  $('.step-indicator').textContent = `${String(nextStepIndex < 0 ? steps.length : nextStepIndex + 1).padStart(2, '0')} / ${String(steps.length).padStart(2, '0')}`;
  $('#stepList').innerHTML = steps.map((step, index) => `<div class="step-row ${step.done ? 'done' : ''}"><span class="step-num">${step.done ? '✓' : String(index + 1).padStart(2, '0')}</span><span><b>${step.title}</b><small>${step.sub}</small></span><span class="step-state">${step.done ? '已完成' : '待完成'}</span></div>`).join('');
  const next = steps.find((step) => !step.done) ?? steps[2];
  $('#continueSetup').innerHTML = `${next.page === 'profile' ? '前往個人資料' : next.page === 'records' ? '輸入修課紀錄' : '查看修業進度'} <span>→</span>`;
  $('#continueSetup').dataset.go = next.page;
  $('#overviewRuleSummary').textContent = !profileComplete() ? '完成個人資料後套用對應版本' : cleanDepartmentName(state.ruleState?.indexEntry?.departmentName) || state.ruleState?.message || '規則資料待確認';
  $('#overviewRuleBadge').textContent = state.ruleState?.status === 'ready' ? '已載入' : '待確認';
}

function renderProfileForm() {
  const entryYear = state.profile?.entryYear ? String(state.profile.entryYear) : '';
  renderEntryYearOptions(entryYear);
  const selectedDepartment = state.profile?.departmentId
    ? requiresClassSection(state.profile.departmentId)
      ? `${state.profile.departmentId}::${state.profile.classSection || ''}`
      : state.profile.departmentId
    : '';
  const departmentIndexLoaded = entryYear && Object.hasOwn(state.majorDepartmentsByYear, entryYear);
  renderDepartmentOptions(selectedDepartment, entryYear, Boolean(entryYear && !departmentIndexLoaded && !state.majorDepartmentErrors[entryYear]));
  $('#otherDepartmentName').value = state.profile?.departmentId === 'OTHER' ? state.profile.departmentName ?? '' : '';
  const other = state.profile?.departmentId === 'OTHER';
  $('#otherDepartmentName').closest('.form-field').hidden = !other;
  $('#otherDepartmentName').required = other;
  $('#otherDepartmentRequired').hidden = !other;
  $('#profileRulesHint').textContent = state.ruleIndexError
    ? `修業規則索引載入失敗：${state.ruleIndexError}`
    : departmentHint(entryYear);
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
  host.innerHTML = state.programs.map((program, index) => {
    const options = state.programOptions[program.type] ?? [];
    const customName = program.customName === true || (program.name && !options.includes(program.name));
    const selectedName = customName ? '__custom__' : program.name ?? '';
    const nameOptions = options.map((name) => `<option value="${escapeHtml(name)}" ${name === selectedName ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('');
    return `<div class="program-row" data-program-index="${index}"><select data-program-field="type" aria-label="學程類型"><option value="minor" ${program.type === 'minor' ? 'selected' : ''}>輔系</option><option value="micro" ${program.type === 'micro' ? 'selected' : ''}>微學程</option><option value="expertise" ${program.type === 'expertise' ? 'selected' : ''}>領域專長</option><option value="credit" ${program.type === 'credit' ? 'selected' : ''}>學分學程</option></select><div class="program-name-control"><select data-program-field="name" aria-label="學程名稱" required><option value="" ${!selectedName ? 'selected' : ''}>請選擇${programTypes[program.type] ?? '學程'}</option>${nameOptions}<option value="__custom__" ${customName ? 'selected' : ''}>其他／自行輸入</option></select><input data-program-field="customName" maxlength="120" value="${customName ? escapeHtml(program.name ?? '') : ''}" placeholder="輸入學程名稱" ${customName ? 'required' : 'hidden disabled'}></div><button type="button" class="icon-remove" data-remove-program="${index}" aria-label="移除學程">×</button></div>`;
  }).join('');
}

function renderRecords() {
  const cloudStatus = $('#cloudRecordsStatus');
  if (cloudStatus) {
    cloudStatus.textContent = state.cloudRecordsError ? '已儲存於此瀏覽器・雲端待同步' : state.cloudRecordsSyncing ? '已儲存於此瀏覽器・雲端同步中' : state.cloudRecordsConfigured ? '此瀏覽器與雲端同步' : '儲存在此瀏覽器';
    cloudStatus.className = `status-pill ${state.cloudRecordsError || state.cloudRecordsSyncing ? 'status-pending' : 'status-success'}`;
  }
  $('#saveCloudRecords').disabled = !state.importPreview;
  $('#importCloudSaveHint').textContent = state.cloudRecordsError
    ? `修課紀錄已儲存在此瀏覽器，雲端同步待確認：${state.cloudRecordsError}`
    : state.cloudRecordsSyncing
      ? '修課紀錄已儲存在此瀏覽器，正在同步至雲端。'
    : state.cloudRecordsConfigured
      ? '確認後會將修課紀錄儲存在此瀏覽器並同步至 Firebase，修業進度會讀取這些紀錄。'
      : '確認後會將修課紀錄儲存在此瀏覽器，修業進度會讀取這些紀錄。';
  renderSavedRecords();
}

function renderSavedRecords() {
  const records = state.records;
  $('#savedRecordsCount').textContent = `${records.length} 筆`;
  const rows = records.slice(0, 400).map((record) => {
    const grade = record.score === '' || record.score == null
      ? (record.gradeLabel || record.status || '待確認')
      : `${record.score} 分`;
    const status = record.confirmed
      ? (record.status || '待確認')
      : (record.issues?.join('、') || '待確認');
    const label = `${record.courseCode || '課號待確認'} ${record.courseName || '課名未辨識'}`;
    return `<div class="saved-record-row ${record.confirmed ? '' : 'record-incomplete'}"><span>${escapeHtml(record.term || '學期待補')}</span><b>${escapeHtml(record.courseCode || '課號待確認')} · ${escapeHtml(record.courseName || '課名未辨識')}</b><span>${record.credits === '' || record.credits == null ? '待補' : `${escapeHtml(record.credits)} 學分`}</span><span>${escapeHtml(grade)}</span><span class="record-status">${escapeHtml(status)}</span><div class="saved-record-actions"><button type="button" data-edit-saved="${escapeHtml(record.id)}" aria-label="編輯 ${escapeHtml(label)}">編輯</button><button type="button" class="delete-saved" data-delete-saved="${escapeHtml(record.id)}" aria-label="刪除 ${escapeHtml(label)}">刪除</button></div></div>`;
  }).join('');
  $('#savedRecordsList').innerHTML = records.length
    ? `<div class="saved-record-row saved-record-head"><span>學期</span><b>課號與課名</b><span>學分</span><span>成績</span><span>狀態</span><span>操作</span></div>${rows}${records.length > 400 ? '<div class="import-preview-note">畫面最多顯示 400 筆；完整紀錄仍會保存並供修業進度計算。</div>' : ''}`
    : '<div class="empty-records">目前尚無已儲存的修課紀錄。</div>';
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
  const completedCredits = Math.max(0, Number(evaluation.completedCredits ?? 0));
  const inProgressCredits = Math.max(0, Number(evaluation.inProgressCredits ?? 0));
  const completedPercent = minimum ? Math.min(100, completedCredits / minimum * 100) : 0;
  const inProgressPercent = minimum ? Math.min(100 - completedPercent, inProgressCredits / minimum * 100) : 0;
  $('#creditProgressLabel').textContent = `${completedCredits} / ${minimum || '—'} 學分`;
  $('#creditProgressBar').style.width = `${completedPercent}%`;
  $('#creditProgressInProgressBar').style.left = `${completedPercent}%`;
  $('#creditProgressInProgressBar').style.width = `${inProgressPercent}%`;
  $('#inProgressCreditLabel').textContent = `${inProgressCredits} 學分`;
  $('#ruleVersionBadge').textContent = rule ? (state.ruleState.status === 'ready' ? '已載入' : '待覆核') : '待確認';
  $('#ruleVersionBadge').className = `mini-badge ${rule && state.ruleState.status === 'ready' ? 'badge-ok' : 'badge-wait'}`;
  const versionRows = [
    ['入學學年', `${state.profile.entryYear} 學年度`],
    ['系所', [standardizeDepartmentSuffix(state.profile.departmentName) || cleanDepartmentName(state.ruleState?.indexEntry?.departmentName) || state.profile.departmentId, state.profile.classSection ? `${state.profile.classSection}班` : ''].filter(Boolean).join(' · ')],
    ['規則檔', state.ruleState?.indexEntry?.file ?? '尚未載入'],
    ['規則來源', rule?.source?.originalFile ?? '待提供'],
  ];
  $('#ruleVersionDetails').innerHTML = versionRows.map(([label, value]) => `<div class="rule-meta-row"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`).join('');
  $('#ruleWarningText').textContent = state.ruleState?.message ?? '規則來源或個人資料尚未完整。';
  const requirements = evaluation.requirements ?? [];
  $('#requirementCount').textContent = `${requirements.length} 項`;
  const renderRequirement = (item) => {
    const statusClass = item.status === '已完成' ? 'req-complete' : item.status === '修習中' ? 'req-progress' : item.status === '尚缺' ? 'req-missing' : 'req-pending';
    return `<div class="requirement-item"><div class="requirement-head"><span class="requirement-status ${statusClass}">${escapeHtml(item.status)}</span><strong>${escapeHtml(item.name)}</strong><span class="req-credit">${item.credits ? `${Number(item.credits)} 學分` : '—'}</span></div></div>`;
  };
  const groupOrder = ['major', 'minor', 'credit', 'micro', 'expertise'];
  const groupNames = { major: '主系', ...programTypes };
  const grouped = new Map(groupOrder.map((key) => [key, []]));
  for (const item of requirements) {
    const key = grouped.has(item.group) ? item.group : 'major';
    grouped.get(key).push(item);
  }
  const renderProgressSummary = (items) => {
    const completedCount = items.filter((item) => item.status === '已完成').length;
    const inProgressCount = items.filter((item) => item.status === '修習中').length;
    const pendingCount = items.filter((item) => item.status === '待確認').length;
    return `完成 ${completedCount} / ${items.length} 項${inProgressCount ? ` · 修習中 ${inProgressCount}` : ''}${pendingCount ? ` · 待確認 ${pendingCount}` : ''}`;
  };
  $('#requirementList').innerHTML = groupOrder.filter((key) => grouped.get(key).length).map((key) => {
    const items = grouped.get(key);
    const title = groupNames[key] ?? '學程';
    if (key === 'major') {
      return `<section class="requirement-group"><div class="requirement-group-heading"><h3>${title}</h3><span>${renderProgressSummary(items)}</span></div><div class="requirement-list">${items.map(renderRequirement).join('')}</div></section>`;
    }
    const programs = new Map();
    for (const item of items) {
      const name = item.programName || item.name || title;
      if (!programs.has(name)) programs.set(name, []);
      programs.get(name).push(item);
    }
    const programBlocks = [...programs.entries()].map(([name, programItems]) => {
      const program = programItems[0].programProgress;
      const target = Number(program?.targetCredits ?? 0);
      const completed = Number(program?.completedCredits ?? 0);
      const inProgress = Number(program?.inProgressCredits ?? 0);
      const completedPercent = target ? Math.min(100, completed / target * 100) : 0;
      const inProgressPercent = target ? Math.min(100 - completedPercent, inProgress / target * 100) : 0;
      const sourceName = program?.sourcePath?.split('/').at(-1);
      const remainingGroups = program?.remainingCourseGroups ?? [];
      const remainingCredits = target ? Math.max(0, target - completed - inProgress) : 0;
      const sourceNote = program?.sourcePath
        ? `依資料夾現有版本與課號比對（${program.availableCourses} 個可認列課號）；申請年度、課群與擇修條件仍須核對，達到學分不代表修畢。`
        : '學程規定資料未載入，無法比對課號。';
      const uncompleted = `<section class="program-uncompleted"><h5>未完成</h5>${remainingGroups.length ? remainingGroups.map((group) => `<div class="program-uncompleted-group"><b>${escapeHtml(group.name)}</b><ul>${group.courses.map((course) => `<li>${escapeHtml(course.name)} <span>${escapeHtml(course.code)}</span></li>`).join('')}</ul></div>`).join('') : remainingCredits ? `<p>依學分門檻尚差 ${remainingCredits} 學分；請依課群及擇修條件補修。</p>` : '<p>目前沒有未完成的可辨識課群。</p>'}</section>`;
      const creditProgress = program ? `<div class="program-credit-progress"><div class="progress-caption"><span>${target ? '學程學分進度' : '已比對學分'}</span><b>${target ? `${completed} / ${target} 學分` : `${completed} 學分`}</b></div>${target ? `<div class="progress-track"><span style="width:${completedPercent}%"></span><span class="progress-in-progress" style="left:${completedPercent}%;width:${inProgressPercent}%"></span></div>` : ''}<div class="progress-secondary"><span>修習中學分</span><b>${inProgress} 學分</b></div>${(program.specialTargets ?? []).map((special) => `<div class="progress-secondary"><span>${escapeHtml(special.label)}</span><b>${special.completedCredits} / ${special.requiredCredits} 學分${special.inProgressCredits ? `（修習中 ${special.inProgressCredits}）` : ''}</b></div>`).join('')}<small>${sourceNote}${sourceName ? ` 資料：${escapeHtml(sourceName)}` : ''}</small>${program.matchedCourses?.length ? `<ul class="program-matched-courses">${program.matchedCourses.map((course) => `<li><span class="${course.status === '已完成' ? 'req-complete' : 'req-progress'}">${escapeHtml(course.status)}</span><b>${escapeHtml(course.code)}</b><span>${escapeHtml(course.name)}</span><small>${Number(course.credits) || 0} 學分</small></li>`).join('')}</ul>` : '<div class="program-no-matches">尚未找到符合規定課號的已完成或修習中紀錄。</div>'}${uncompleted}${program.message ? `<div class="program-rule-note">${escapeHtml(program.message)}</div>` : ''}</div>` : '';
      return `<section class="program-progress-block"><div class="program-progress-heading"><h4>${escapeHtml(name)}</h4><span>${renderProgressSummary(programItems)}</span></div><div class="requirement-list">${programItems.map(renderRequirement).join('')}</div>${creditProgress}</section>`;
    }).join('');
    return `<section class="requirement-group"><div class="requirement-group-heading"><h3>${escapeHtml(title)}</h3><span>${renderProgressSummary(items)}</span></div>${programBlocks}</section>`;
  }).join('') || '<div class="empty-records">目前沒有可檢核的規則項目；請查看待確認原因。</div>';
}

function renderAvoidGrid() {
  const host = $('#avoidGrid');
  const selected = new Set((state.preferences['1152']?.avoidSlots ?? []).filter((key) => Number(key.split(':')[0]) <= 5));
  host.innerHTML = `<div class="avoid-period-label">節次／星期</div>${timetableWeekdays.map((day) => `<div class="avoid-period-label">${day.name}</div>`).join('')}` + periods.map((period) => `<div class="avoid-period-label">${period}</div>${timetableWeekdays.map((day) => { const key = `${day.id}:${period}`; return `<button type="button" class="avoid-cell ${selected.has(key) ? 'selected' : ''}" data-slot="${key}" aria-pressed="${selected.has(key)}" aria-label="星期${day.name}第${period}節${selected.has(key) ? '，已避開' : ''}"></button>`; }).join('')}`).join('');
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
  }).join('') : '<div class="fixed-empty">沒有符合條件的 1152 學期已選上或修習中紀錄。</div>';
  if (result.issues.length) $('#plannerSaveNote').textContent = result.issues.join(' ');
  else $('#plannerSaveNote').textContent = '條件會儲存在目前瀏覽器。';
  return result;
}

function renderTermRequiredCourses() {
  const panel = $('#termRequiredPanel');
  const check = plannerProfileCheck();
  if (!check.ready) { panel.hidden = true; return []; }
  const term = $('#plannerTerm').value || '1152';
  const year = Number(state.profile.entryYear);
  const academicYear = Number(term.slice(0, 3));
  const semester = Number(term.slice(3));
  const grade = academicYear - year + 1;
  const courses = requiredCoursesForTerm(state.ruleState.rule, year, term)
    .sort((a, b) => Number(b.category === '系必修') - Number(a.category === '系必修') || a.courseCode.localeCompare(b.courseCode));
  const classText = state.profile.classSection ? `${state.profile.classSection} 班` : '此系規則未區分班別';
  $('#termRequiredCaption').textContent = `${grade} 年級${semester === 1 ? '上' : '下'}學期 · ${classText} · 系定必修優先（系、院必修不套用分發條件）`;
  $('#termRequiredCount').textContent = `${courses.length} 門`;
  $('#termRequiredList').innerHTML = courses.length ? courses.map((course) => {
    const allOfferings = state.courseData?.offerings.filter((offering) => baseCourseCode(offering.courseCode) === course.courseCode) ?? [];
    const chosenOfferings = offeringsForRequiredCourse(course.courseCode, allOfferings, state.profile.classSection);
    const timeText = !state.courseData ? '開課資料未載入'
      : chosenOfferings.length ? chosenOfferings.map((offering) => {
        const section = String(offering.section ?? offering.courseCode.split('-')[1] ?? '').toUpperCase();
        return `${section && section !== '*' ? `${section}班：` : ''}${formatMeetingTime(offering)}`;
      }).join('；')
        : allOfferings.length ? `未找到${state.profile.classSection || ''}班時段` : '本學期未開設';
    return `<div class="term-required-row"><b>${escapeHtml(course.courseCode)}</b><span>${escapeHtml(course.courseName)}</span><small>${escapeHtml(course.category)} · ${escapeHtml(course.term)} · ${Number(course.credits)} 學分</small><span class="term-required-time">${escapeHtml(timeText)}</span></div>`;
  }).join('') : '<div class="fixed-empty">此年度規則尚未整理出可對應本學期的必修課號。</div>';
  panel.hidden = false;
  return courses;
}

function renderPlanner() {
  $('#planResults').hidden = true;
  const preferences = state.preferences['1152'] ?? { creditLimit: 18, avoidSlots: [] };
  const savedCreditLimit = Number(preferences.creditLimit ?? 18);
  $('#creditLimit').value = Number.isInteger(savedCreditLimit) ? Math.min(50, Math.max(9, savedCreditLimit)) : 18;
  if (!state.courseData) {
    $('#plannerDataSummary').textContent = '1152 學期 · 開課資料尚未載入';
    $('#plannerFileCount').textContent = '資料未載入';
    $('#retryCourseData').hidden = false;
    $('#eligibleCount').textContent = '—'; $('#notOpenCount').textContent = '—'; $('#uncertainCount').textContent = '—';
    $('#courseDataMessage').textContent = state.courseError || '課程資料無法載入。';
    $('#courseDataMessage').hidden = false;
  } else {
    $('#retryCourseData').hidden = true;
    $('#courseDataMessage').hidden = true;
    const courses = state.courseData.offerings;
    $('#plannerDataSummary').textContent = `1152 學期 · ${formatCount(courses.length)} 班次 · 擷取日期 ${state.courseData.retrievedAt} · 來源檔及擷取日可於結果中查看`;
    $('#plannerFileCount').textContent = `${formatCount(state.courseData.files.length)} 份檔案`;
    const distributionContext = getDistributionContext();
    $('#eligibleCount').textContent = String(courses.filter((course) => isPlannerEligible(course, distributionContext)).length);
    $('#notOpenCount').textContent = String(courses.filter((course) => course.offeringStatus === '不開放初選').length);
    $('#uncertainCount').textContent = String(courses.filter((course) => course.timeStatus !== '可解析'
      || evaluateDistributionEligibility(course, distributionContext).status === 'unknown'
      || course.offeringStatus === '開課狀態待確認').length);
  }
  renderAvoidGrid();
  renderFixedList();
  const profileCheck = plannerProfileCheck();
  const checkPanel = $('#plannerProfileCheck');
  const profileSummary = `${profileCheck.departmentLabel} · ${profileCheck.entryYear ? `${profileCheck.entryYear} 入學年` : '入學年待確認'} · ${profileCheck.grade ? `${profileCheck.grade} 年級` : '年級待確認'} · ${profileCheck.classLabel}`;
  checkPanel.classList.toggle('is-ready', profileCheck.ready);
  $('#plannerProfileTitle').textContent = profileCheck.ready ? '排課依據已確認' : '排課依據尚未確認';
  $('#plannerProfileSummary').textContent = profileCheck.ready
    ? `${profileSummary}（${$('#plannerTerm').value} 學期）。系定必修先排，剩餘學分與時段再補符合分發條件的課程。`
    : `${profileSummary}。${profileCheck.message}`;
  $('#generatePlans').disabled = !profileCheck.ready;
  $('#plannerSaveNote').textContent = profileCheck.ready ? '系所、年級與班別依個人資料及本學期確認。' : '請先完成系所、年級、班別與適用規則確認。';
  renderTermRequiredCourses();
  if (state.plans) renderPlanResult();
}

function renderWeekGrid(courses) {
  const displayPeriods = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C'];
  const cells = new Map();
  courses.forEach((course, index) => (course.meetingSlots ?? []).forEach((meeting) => (meeting.periods ?? []).forEach((period) => {
    const key = `${meeting.weekday}:${period}`;
    cells.set(key, { course, index });
  })));
  let html = '<div class="week-head"></div>' + timetableWeekdays.map((day) => `<div class="week-head">週${day.name}</div>`).join('');
  displayPeriods.forEach((period) => {
    html += `<div class="week-time">${period}</div>`;
    timetableWeekdays.forEach((day) => {
      const cell = cells.get(`${day.id}:${period}`);
      const courseName = cell?.course.courseNameZh || '課程名稱待補';
      html += `<div class="week-slot">${cell ? `<div class="week-event tone-${cell.index % 4}" title="${escapeHtml(courseName)}" aria-label="${escapeHtml(courseName)}">${escapeHtml(courseName)}</div>` : ''}</div>`;
    });
  });
  return html;
}

function renderPlanResult() {
  $('#planResults').hidden = false;
  const result = state.plans;
  $('#planCount').textContent = `${result.plans.length} 組`;
  const snapshot = state.courseData?.retrievedAt ?? '—';
  $('#planResultCaption').textContent = `${result.plans.length ? '依序優先涵蓋系定必修、本學期應修必修與已申請學程尚缺項目，再安排其他課程。' : '目前資料與條件下沒有可輸出的組合。'} 資料版本：1152-${snapshot}。`;
  $('#plannerDisclaimer').textContent = `資料擷取自 ${snapshot}，靜態資料不代表目前開課、剩餘名額或保證選上。`;
  $('#excludedCount').textContent = `${result.excluded.length} 班`;
  if (!result.plans.length) {
    const summary = new Map();
    for (const item of result.excluded) for (const reason of item.reasons) summary.set(reason, (summary.get(reason) ?? 0) + 1);
    const reasonRows = [...summary.entries()].map(([reason, count]) => `<li>${escapeHtml(reason)}：${count} 班</li>`).join('');
    const messages = [...result.warnings];
    if (state.courseError) messages.unshift(state.courseError);
    $('#planList').innerHTML = `<div class="plan-empty"><div class="plan-empty-icon">!</div><h3>${messages.some((message) => message.includes('超過')) ? '目前固定課程超過學分上限' : '目前沒有可行排課組合'}</h3><p>${escapeHtml(messages.join(' ') || '資料中的班次未符合自動排課條件；系統不會把未確認班次當成可選課程。')}</p>${reasonRows ? `<ul>${reasonRows}</ul>` : ''}<p>你可以調整學分上限或避開時段，再重新計算。名額與選課資格請以校方系統為準。</p></div>`;
  } else {
    $('#planList').innerHTML = result.plans.map((plan, index) => `<article class="plan-card"><div class="plan-card-head"><h3>建議組合 ${index + 1}</h3><span class="mini-badge badge-ok">系定必修 ${plan.departmentRequiredCovered}/${plan.departmentRequiredTotal}</span></div><div class="plan-card-meta"><span>本學期應修必修 <b>${plan.requiredCovered}/${plan.requiredTotal}</b></span>${plan.programRequiredTotal ? `<span>學程待修項目 <b>${plan.programRequiredCovered}/${plan.programRequiredTotal}</b></span>` : ''}<span>總學分 <b>${plan.credits}</b></span><span>課程 <b>${plan.courses.length}</b> 門</span><span>資料擷取日 <b>${escapeHtml(snapshot)}</b></span></div><div class="week-grid">${renderWeekGrid(plan.courses)}</div><div class="plan-courses">${plan.courses.map((course) => `<div class="plan-course"><b>${escapeHtml(course.courseNameZh)}</b><span>${escapeHtml(course.credits)} 學分 · 週${course.meetingSlots.map((slot) => `${weekdays.find((day) => day.id === slot.weekday)?.name ?? '?'} ${slot.periods.join('')}`).join('、週')}</span><small class="course-gap-note">${(course.gapReasons ?? []).map(escapeHtml).join('；')}</small></div>`).join('')}</div><div class="plan-actions"><button data-copy-plan="${index}">複製課號／班次</button><a class="external-selection-link" href="https://cis.ncu.edu.tw/Course/main/news/announce" target="_blank" rel="noopener noreferrer">前往校方選課系統 ↗</a></div></article>`).join('');
  }
  const preview = result.excluded.slice(0, 50);
  $('#excludedList').innerHTML = preview.map(({ course, reasons }) => {
    const distributionText = String(course.distributionConditionText ?? '').trim();
    const explanation = `${reasons.join('、')}${distributionText ? `；分發條件：${distributionText}` : ''}`;
    return `<div class="excluded-row"><b>${escapeHtml(course.courseCode)}</b><span>${escapeHtml(course.courseNameZh)}</span><span>${escapeHtml(explanation)}</span></div>`;
  }).join('') + (result.excluded.length > preview.length ? `<div class="excluded-row"><b>其餘 ${result.excluded.length - preview.length} 班</b><span>已省略預覽；共 ${result.excluded.length} 班</span><span>依相同規則排除</span></div>` : '');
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
  const saved = await demoRepository.savePlannerPreferences(state.user.uid, '1152', preferences);
  state.cloudDataError = saved.cloudError ?? '';
  renderStorageMode();
  invalidatePlanResults();
  if (showMessage) notify(state.cloudDataError ? '排課條件已儲存於此瀏覽器；雲端同步待確認' : '排課條件已儲存');
}

function syncRecordBookInBackground(uid, recordBook) {
  const savedAt = recordBook.updatedAt;
  void demoRepository.syncRecords(uid, recordBook).then((result) => {
    if (state.user?.uid !== uid || state.recordBook?.updatedAt !== savedAt) return;
    state.cloudRecordsSyncing = false;
    state.cloudRecordsSyncPending = !result.synced;
    state.cloudRecordsError = result.cloudError ?? '';
    if (result.synced) state.recordBook = { ...state.recordBook, cloudSyncPending: false };
    renderStorageMode();
    renderRecords();
  }).catch((error) => {
    if (state.user?.uid !== uid || state.recordBook?.updatedAt !== savedAt) return;
    state.cloudRecordsSyncing = false;
    state.cloudRecordsSyncPending = true;
    state.cloudRecordsError = error.message || '雲端同步失敗，資料已保存在此瀏覽器。';
    renderStorageMode();
    renderRecords();
  });
}

async function persistRecords(records, metadata = {}, { syncNow = false } = {}) {
  const uid = state.user.uid;
  const savedBook = await demoRepository.saveRecords(state.user.uid, records, {
    student: metadata.student ?? state.recordBook?.student ?? {},
    sourceFileName: metadata.sourceFileName ?? state.recordBook?.sourceFileName ?? '',
    sourcePageCount: Object.hasOwn(metadata, 'sourcePageCount') ? metadata.sourcePageCount : (state.recordBook?.sourcePageCount ?? null),
  });
  state.records = records;
  state.recordBook = savedBook;
  state.cloudRecordsSyncing = savedBook.cloudSyncPending === true;
  state.cloudRecordsSyncPending = savedBook.cloudSyncPending === true;
  state.cloudRecordsError = savedBook.cloudError ?? '';
  renderStorageMode();
  invalidatePlanResults();
  renderRecords(); renderOverview();
  void refreshRules().then(() => { renderAudit(); renderOverview(); }).catch((error) => console.error(error));
  if (state.cloudRecordsSyncing && syncNow) {
    const result = await demoRepository.syncRecords(uid, savedBook);
    state.cloudRecordsSyncing = false;
    state.cloudRecordsSyncPending = !result.synced;
    state.cloudRecordsError = result.cloudError ?? '';
    if (result.synced) state.recordBook = { ...savedBook, cloudSyncPending: false };
    renderStorageMode();
    renderRecords();
  } else if (state.cloudRecordsSyncing) syncRecordBookInBackground(uid, savedBook);
}

function renderImportPreview() {
  const preview = state.importPreview;
  $('#importPreview').hidden = !preview;
  if (!preview) return;
  const { records, sourceLabel } = preview;
  const complete = records.filter((record) => record.confirmed).length;
  $('#importPreviewSummary').textContent = `${sourceLabel} · 辨識 ${records.length} 筆課程，其中 ${complete} 筆欄位完整${records.length - complete ? `，${records.length - complete} 筆待確認` : ''}。`;
  const rows = records.slice(0, 400).map((record) => {
    const label = `${record.courseCode || '課號待確認'} ${record.courseName || '課名未辨識'}`;
    return `<div class="preview-record-row ${record.confirmed ? '' : 'record-incomplete'}"><span>${escapeHtml(record.term || '學期待補')}</span><b>${escapeHtml(record.courseCode || '課號待確認')} · ${escapeHtml(record.courseName || '課名未辨識')}</b><span>${record.credits === '' ? '待補' : `${escapeHtml(record.credits)} 學分`}</span><span>${record.score === '' ? escapeHtml(record.gradeLabel || record.status) : `${escapeHtml(record.score)} 分`}</span><span>${escapeHtml(record.issues?.join('、') || record.status)}</span><div class="record-actions"><button type="button" data-edit-preview="${escapeHtml(record.id)}" aria-label="修正 ${escapeHtml(label)}">修正</button><button type="button" class="delete-record" data-delete-preview="${escapeHtml(record.id)}" aria-label="移除 ${escapeHtml(label)}">移除</button></div></div>`;
  }).join('');
  $('#importPreviewRecords').innerHTML = `<div class="preview-record-row preview-record-head"><span>學期</span><b>課號與課名</b><span>學分</span><span>成績</span><span>狀態／待確認</span><span>操作</span></div>${rows}${records.length > 400 ? '<div class="import-preview-note">畫面最多顯示 400 筆；儲存時仍會包含完整資料。</div>' : ''}`;
}

function openRecordEditor(mode, recordId) {
  const record = mode === 'preview'
    ? state.importPreview?.records.find((item) => item.id === recordId)
    : state.records.find((item) => item.id === recordId);
  if (!record) return;
  state.recordEditor = { mode, recordId };
  $('#recordEditTitle').textContent = mode === 'preview' ? '修正辨識結果' : '編輯修課紀錄';
  $('#recordEditHelp').textContent = mode === 'preview'
    ? '修正欄位後儲存到辨識預覽；確認並儲存整批紀錄前仍可移除。'
    : '儲存後更新目前瀏覽器，並同步到 Firebase（若已設定）。';
  $('#recordEditError').hidden = true;
  $('#recordEditError').textContent = '';
  $('#editRecordTerm').value = record.term ?? '';
  $('#editRecordCode').value = record.courseCode ?? '';
  $('#editRecordName').value = record.courseName ?? '';
  $('#editRecordCredits').value = record.credits ?? '';
  $('#editRecordScore').value = record.score ?? '';
  $('#editRecordGradeLabel').value = record.gradeLabel ?? '';
  $('#editRecordStatus').innerHTML = statusOptions.map((status) => `<option value="${escapeHtml(status)}" ${record.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('');
  $('#recordEditDialog').showModal();
  $('#editRecordTerm').focus();
}

function closeRecordEditor() {
  const dialog = $('#recordEditDialog');
  if (dialog.open) dialog.close();
  state.recordEditor = null;
}

function editedRecordFromForm(record) {
  const scoreText = $('#editRecordScore').value.trim();
  const next = {
    ...record,
    term: $('#editRecordTerm').value.trim(),
    courseCode: $('#editRecordCode').value.trim().toUpperCase(),
    courseName: $('#editRecordName').value.trim(),
    credits: $('#editRecordCredits').value === '' ? '' : Number($('#editRecordCredits').value),
    score: scoreText === '' ? '' : Number(scoreText),
    gradeLabel: $('#editRecordGradeLabel').value.trim(),
    status: scoreText === '' ? $('#editRecordStatus').value : (statusFromScore(Number(scoreText)) || $('#editRecordStatus').value),
    updatedAt: new Date().toISOString(),
  };
  if (scoreText !== '') next.gradeLabel = '';
  if (next.courseCode !== record.courseCode || next.term !== record.term) {
    const currentTermMatch = next.term === '1152' && state.courseData?.offerings.some((course) => baseCourseCode(course.courseCode) === baseCourseCode(next.courseCode));
    next.parseStatus = currentTermMatch ? '人工核對課號' : next.term === '1152' ? '課號未在目前開課資料中，請人工核對' : '人工核對歷史學期紀錄';
  }
  return next;
}

async function submitRecordEdit(event) {
  event.preventDefault();
  const editor = state.recordEditor;
  if (!editor) return;
  const record = editor.mode === 'preview'
    ? state.importPreview?.records.find((item) => item.id === editor.recordId)
    : state.records.find((item) => item.id === editor.recordId);
  if (!record) { closeRecordEditor(); return; }
  const next = editedRecordFromForm(record);
  const otherRecords = editor.mode === 'saved'
    ? state.records.filter((item) => item.id !== record.id)
    : state.records;
  const otherCandidates = editor.mode === 'preview'
    ? state.importPreview.records.filter((item) => item.id !== record.id)
    : [];
  const errors = validateRecord(next, otherRecords, otherCandidates);
  if (errors.length) {
    $('#recordEditError').textContent = errors.join('；');
    $('#recordEditError').hidden = false;
    return;
  }
  next.confirmed = true;
  next.issues = [];
  const submit = $('#recordEditForm button[type="submit"]');
  submit.disabled = true;
  try {
    if (editor.mode === 'preview') {
      state.importPreview.records = state.importPreview.records.map((item) => item.id === record.id ? next : item);
      closeRecordEditor();
      renderImportPreview();
      renderRecords();
      notify('辨識結果已更新');
      return;
    }
    await persistRecords(state.records.map((item) => item.id === record.id ? next : item), {}, { syncNow: true });
    closeRecordEditor();
    notify(state.cloudRecordsError ? '修課紀錄已更新；雲端同步待確認' : '修課紀錄已更新');
  } catch (error) {
    $('#recordEditError').textContent = error.message || '儲存修正失敗，請重試。';
    $('#recordEditError').hidden = false;
  } finally {
    submit.disabled = false;
  }
}

function removePreviewRecord(recordId) {
  if (!state.importPreview) return;
  const removed = state.importPreview.records.find((record) => record.id === recordId);
  state.importPreview.records = state.importPreview.records.filter((record) => record.id !== recordId);
  if (!state.importPreview.records.length) state.importPreview = null;
  renderImportPreview();
  renderRecords();
  notify(removed ? `已從預覽移除 ${removed.courseCode || '此紀錄'}` : '辨識預覽已更新');
}

async function removeSavedRecord(recordId) {
  const record = state.records.find((item) => item.id === recordId);
  if (!record) return;
  const label = `${record.courseCode || '課號待確認'} ${record.courseName || '課名未辨識'}（${record.term || '學期待補'}）`;
  const message = state.cloudRecordsConfigured
    ? `確定刪除「${label}」？此筆紀錄會從此瀏覽器移除，並同步刪除雲端紀錄。`
    : `確定刪除「${label}」？此筆紀錄會從目前瀏覽器的修課紀錄移除。`;
  if (!await openConfirmDialog('刪除這筆修課紀錄', message, '刪除紀錄')) return;
  try {
    await persistRecords(state.records.filter((item) => item.id !== recordId), {}, { syncNow: true });
    notify(state.cloudRecordsError ? '紀錄已從此瀏覽器移除；雲端同步待確認' : '修課紀錄已刪除');
  } catch (error) {
    notify(error.message || '刪除紀錄失敗，請重試');
  }
}

function parsePastedTranscript() {
  const text = $('#transcriptText').value;
  if (!text.trim()) { notify('請先貼上修課紀錄文字'); return; }
  if (!state.courseData) { notify('課程資料尚未載入，請稍後重試'); return; }
  const button = $('#parseTextButton');
  button.disabled = true;
  button.textContent = '正在辨識…';
  $('#parseMessage').hidden = true;
  try {
    const drafts = parseTranscript(text, state.courseData.offerings, state.records);
    if (!drafts.length) throw new Error('找不到修課表格資料。請確認文字包含學期標題、課號、課名與成績欄位。');
    const now = new Date().toISOString();
    const existingAndImported = [...state.records];
    const records = drafts.map((draft) => {
      const record = {
        ...draft, sourceType: 'text-import', id: crypto.randomUUID?.() ?? `record-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        score: draft.score ?? '', confirmed: false, issues: [], updatedAt: now,
      };
      record.issues = validateRecord(record, existingAndImported, []);
      record.confirmed = record.issues.length === 0;
      if (!record.confirmed && !record.issues.length) record.issues = ['請確認辨識欄位'];
      existingAndImported.push(record);
      return record;
    });
    state.importPreview = { records, sourceLabel: '貼上的修課紀錄文字' };
    $('#parseMessage').hidden = true;
    renderImportPreview();
    renderRecords();
  } catch (error) {
    $('#parseMessage').hidden = false;
    $('#parseMessage').textContent = error.message || '文字辨識失敗，請確認格式後重試。';
  } finally {
    button.disabled = !$('#transcriptText').value.trim();
    button.innerHTML = '辨識文字 <span>→</span>';
  }
}

async function saveImportedRecords() {
  const preview = state.importPreview;
  if (!preview) return;
  const unresolved = preview.records.filter((record) => record.confirmed !== true);
  if (unresolved.length) {
    const message = `還有 ${unresolved.length} 筆待確認。請先修正或移除，全部確認後才能儲存。`;
    $('#parseMessage').textContent = message;
    $('#parseMessage').hidden = false;
    notify(message);
    return;
  }
  const existingKeys = new Set(state.records.map((record) => `${baseCourseCode(record.courseCode)}:${record.term}`));
  const incoming = preview.records.filter((record) => !existingKeys.has(`${baseCourseCode(record.courseCode)}:${record.term}`));
  if (incoming.length !== preview.records.length) {
    const message = '辨識清單含有已儲存的課號與學期。請移除重複項目或修正後再儲存。';
    $('#parseMessage').textContent = message;
    $('#parseMessage').hidden = false;
    notify(message);
    return;
  }
  if (!incoming.length) { notify('此次辨識的課程已全部存在於修課紀錄'); return; }
  const button = $('#saveCloudRecords');
  button.disabled = true;
  button.textContent = '儲存中…';
  try {
    await persistRecords([...state.records, ...incoming], { sourceFileName: '貼上修課紀錄文字', sourcePageCount: null });
    state.importPreview = null;
    renderImportPreview();
    $('#parseMessage').hidden = true;
    notify(state.cloudRecordsError || state.cloudRecordsSyncing ? '修課紀錄已儲存於此瀏覽器；雲端同步待確認' : '修課紀錄已儲存');
  } catch (error) {
    $('#importCloudSaveHint').textContent = error.message || '此瀏覽器儲存失敗，請確認瀏覽器儲存空間後重試。';
    notify('修課紀錄儲存失敗，請重試');
  } finally {
    button.disabled = !state.importPreview;
    button.innerHTML = '確認並儲存修課紀錄 <span>→</span>';
  }
}

async function generatePlans() {
  if (!state.courseData) { notify('開課資料未載入，請使用「重試」'); return; }
  const planningTerm = $('#plannerTerm').value || '1152';
  const profileCheck = plannerProfileCheck(planningTerm);
  if (!profileCheck.ready) { notify(profileCheck.message || '請先確認系所、年級、班別與適用規則'); return; }
  const limit = Number($('#creditLimit').value);
  if (!Number.isInteger(limit) || limit < 9 || limit > 50) { notify('學分上限請設定為 9 至 50 的正整數'); $('#creditLimit').focus(); return; }
  await savePlannerPreferences(false);
  const preferences = state.preferences['1152'];
  const fixedResult = findFixedCourses(state.records, state.courseData.offerings, '1152', preferences.fixedRecordIds);
  const activeRecordCodes = new Set(state.records.filter((record) => record.confirmed && ['已完成', '修習中', '已選上'].includes(record.status)).map((record) => baseCourseCode(record.courseCode)));
  const termRequiredCourses = requiredCoursesForTerm(state.ruleState?.rule, state.profile?.entryYear, planningTerm)
    .filter((item) => !activeRecordCodes.has(baseCourseCode(item.courseCode)));
  const required = termRequiredCourses.map((item) => item.courseCode);
  const departmentRequired = termRequiredCourses.filter((item) => item.category === '系必修').map((item) => item.courseCode);
  const programRequirementGroups = (state.programProgress ?? []).flatMap((program) => (program.remainingCourseGroups ?? [])
    .map((group) => {
      const courses = Array.isArray(group) ? group : Array.isArray(group.courses) ? group.courses : [];
      return {
        programName: [program.programName, group.name].filter(Boolean).join(' · '),
        courseCodes: courses.map((course) => typeof course === 'string' ? course : course.code)
          .filter((code) => code && !activeRecordCodes.has(baseCourseCode(code))),
      };
    }))
    .filter((group) => group.courseCodes.length);
  const programRequiredCourseGroups = programRequirementGroups.map((group) => group.courseCodes);
  const excludedCourseCodes = state.records.filter((record) => record.confirmed && record.status !== '待確認').map((record) => record.courseCode);
  const result = generateSchedules({
    offerings: state.courseData.offerings, fixedCourses: fixedResult.fixed,
    avoidSlots: preferences.avoidSlots ?? [], creditLimit: limit,
    requiredCourseCodes: required, departmentRequiredCourseCodes: departmentRequired,
    termRequiredCourseDetails: termRequiredCourses,
    programRequiredCourseGroups, programRequirementGroups, excludeCourseCodes: excludedCourseCodes,
    distributionContext: getDistributionContext(planningTerm), maxResults: 5,
  });
  result.warnings.unshift(...fixedResult.issues);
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
  if (event.target.closest('#parseTextButton')) { parsePastedTranscript(); return; }
  if (event.target.closest('#saveCloudRecords')) { await saveImportedRecords(); return; }
  if (event.target.closest('#discardImportPreview')) { state.importPreview = null; renderImportPreview(); renderRecords(); return; }
  const editPreview = event.target.closest('[data-edit-preview]');
  if (editPreview) { openRecordEditor('preview', editPreview.dataset.editPreview); return; }
  const deletePreview = event.target.closest('[data-delete-preview]');
  if (deletePreview) { removePreviewRecord(deletePreview.dataset.deletePreview); return; }
  const editSaved = event.target.closest('[data-edit-saved]');
  if (editSaved) { openRecordEditor('saved', editSaved.dataset.editSaved); return; }
  const deleteSaved = event.target.closest('[data-delete-saved]');
  if (deleteSaved) { await removeSavedRecord(deleteSaved.dataset.deleteSaved); return; }
  if (event.target.closest('#recordEditCancel')) { closeRecordEditor(); return; }
  const avoid = event.target.closest('[data-slot]');
  if (avoid) { avoid.classList.toggle('selected'); avoid.setAttribute('aria-pressed', avoid.classList.contains('selected')); await savePlannerPreferences(); state.plans = null; return; }
  if (event.target.closest('#clearAvoid')) { $$('.avoid-cell').forEach((button) => { button.classList.remove('selected'); button.setAttribute('aria-pressed', 'false'); }); await savePlannerPreferences(); invalidatePlanResults(); return; }
  if (event.target.closest('#generatePlans')) { await generatePlans(); return; }
  if (event.target.closest('#retryCourseData')) { await loadDataForUser(); notify(state.courseData ? '開課資料已重新載入' : '開課資料仍無法載入'); return; }
  const copyButton = event.target.closest('[data-copy-plan]');
  if (copyButton) { await copyPlan(Number(copyButton.dataset.copyPlan)); return; }
  if (event.target.closest('#deleteData')) {
    const confirmed = await openConfirmDialog('刪除我的個人資料', '將刪除你的個人資料、修課紀錄與排課偏好，且無法復原。雲端會保留一筆空白同步標記，避免其他裝置恢復舊資料。課程和規則資料不受影響。', '確認刪除');
    if (confirmed) {
      const result = await demoRepository.deletePersonalData(state.user.uid);
      state.profile = null; state.records = []; state.recordBook = null; state.preferences = {}; state.plans = null;
      state.cloudRecordsError = result.cloudError || '';
      state.cloudDataError = result.cloudError || '';
      state.cloudRecordsSyncPending = false; state.cloudRecordsSyncing = false;
      renderStorageMode();
      await refreshRules(); renderAll();
      notify(result.cloudDeleted ? '個人資料已刪除' : `本機資料已刪除；${result.cloudError}`);
    }
  }
}

async function handleChange(event) {
  const programField = event.target.closest('[data-program-field]');
  if (programField) {
    const row = programField.closest('[data-program-index]');
    if (row) {
      const index = Number(row.dataset.programIndex);
      const program = state.programs[index];
      const field = programField.dataset.programField;
      if (field === 'type') {
        program.type = programField.value;
        program.name = '';
        program.customName = false;
        renderProgramRows();
      } else if (field === 'name' && programField.value === '__custom__') {
        program.name = '';
        program.customName = true;
        renderProgramRows();
        $(`[data-program-index="${index}"] [data-program-field="customName"]`)?.focus();
      } else if (field === 'name') {
        program.name = programField.value;
        program.customName = false;
      } else if (field === 'customName') {
        program.name = programField.value;
        program.customName = true;
      }
    }
    return;
  }
  if (event.target.id === 'departmentId') {
    const other = event.target.value === 'OTHER';
    $('#otherDepartmentName').closest('.form-field').hidden = !other;
    $('#otherDepartmentName').required = other;
    $('#otherDepartmentRequired').hidden = !other;
  }
  if (event.target.id === 'entryYear') {
    const entryYear = event.target.value;
    const currentDepartment = $('#departmentId').value;
    if (!entryYear) {
      renderDepartmentOptions('', '');
      $('#profileRulesHint').textContent = departmentHint('');
      $('#otherDepartmentName').closest('.form-field').hidden = true;
      $('#otherDepartmentName').required = false;
      $('#otherDepartmentRequired').hidden = true;
      return;
    }
    renderDepartmentOptions('', entryYear, true);
    $('#profileRulesHint').textContent = departmentHint(entryYear);
    let departments = [];
    try { departments = await loadMajorDepartmentsForYear(entryYear); }
    catch {
      if ($('#entryYear').value !== entryYear) return;
      renderDepartmentOptions('', entryYear);
      $('#profileRulesHint').textContent = departmentHint(entryYear);
      $('#otherDepartmentName').closest('.form-field').hidden = true;
      $('#otherDepartmentName').required = false;
      $('#otherDepartmentRequired').hidden = true;
      return;
    }
    if ($('#entryYear').value !== entryYear) return;
    const available = departments.some(({ value }) => value === currentDepartment);
    const nextDepartment = currentDepartment === 'OTHER' || available ? currentDepartment : '';
    renderDepartmentOptions(nextDepartment, entryYear);
    const other = nextDepartment === 'OTHER';
    $('#otherDepartmentName').closest('.form-field').hidden = !other;
    $('#otherDepartmentName').required = other;
    $('#otherDepartmentRequired').hidden = !other;
    $('#profileRulesHint').textContent = departmentHint(entryYear);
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
  const selection = parseDepartmentSelection($('#departmentId').value);
  const departmentId = selection.departmentId;
  const classSection = selection.classSection;
  const entryYear = Number($('#entryYear').value);
  const entry = state.ruleIndex.find((item) => Number(item.entryYear) === entryYear && item.departmentId === departmentId && item.programType === 'department');
  const selectedDepartmentValue = $('#departmentId').value;
  const option = indexedDepartments(entryYear).find((item) => item.value === selectedDepartmentValue);
  if (!departmentId || !selectableEntryYears().includes(entryYear) || (departmentId !== 'OTHER' && !option)) { notify('請選擇 Major 清單中對應的系所與入學學年'); return; }
  if (requiresClassSection(departmentId) && !classSection) { notify('請選擇 A 班或 B 班'); return; }
  const departmentName = departmentId === 'OTHER' ? $('#otherDepartmentName').value.trim() : option?.name || cleanDepartmentName(entry?.departmentName) || departmentId;
  if (departmentId === 'OTHER' && !departmentName) { notify('請填寫系所名稱'); $('#otherDepartmentName').focus(); return; }
  const appliedPrograms = state.programs.map((program) => ({ type: program.type, typeName: programTypes[program.type] ?? '學程', name: String(program.name ?? '').trim() }));
  if (appliedPrograms.length > 100) { notify('已申請學程最多同步 100 項'); return; }
  if (appliedPrograms.some((program) => !program.name)) { notify('請補齊已申請學程名稱，或移除空白欄位'); return; }
  const updated = { departmentId, departmentName, classSection, entryYear, appliedPrograms, updatedAt: new Date().toISOString() };
  try {
    const saved = await demoRepository.saveProfile(state.user.uid, updated);
    state.profile = updated;
    state.cloudDataError = saved.cloudError ?? '';
    renderStorageMode();
    invalidatePlanResults();
    await refreshRules();
    renderAll();
    notify(state.cloudDataError ? '個人資料已儲存於此瀏覽器；雲端同步待確認' : '個人資料已儲存');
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
document.addEventListener('change', (event) => { handleChange(event).catch((error) => { console.error(error); notify('設定儲存失敗'); }); });
window.addEventListener('online', () => {
  if (!state.user) return;
  const uid = state.user.uid;
  void demoRepository.syncPendingUserData(uid).then((result) => {
    if (state.user?.uid !== uid) return;
    state.cloudDataError = result.cloudError ?? '';
    renderStorageMode();
  });
  if (state.cloudRecordsSyncPending && !state.cloudRecordsSyncing) {
    state.cloudRecordsSyncing = true;
    state.cloudRecordsError = '';
    renderStorageMode();
    renderRecords();
    syncRecordBookInBackground(uid, state.recordBook);
  }
});
$('#transcriptText').addEventListener('input', (event) => {
  $('#parseTextButton').disabled = !event.currentTarget.value.trim();
  $('#parseMessage').hidden = true;
  if (state.importPreview) {
    state.importPreview = null;
    renderImportPreview();
    renderRecords();
  }
});
$('#recordEditForm').addEventListener('submit', submitRecordEdit);
$('#recordEditCancel').addEventListener('click', closeRecordEditor);
$('#recordEditDialog').addEventListener('close', () => { state.recordEditor = null; });
$('#editRecordScore').addEventListener('input', (event) => {
  if (event.currentTarget.value.trim() === '') return;
  const status = statusFromScore(Number(event.currentTarget.value));
  if (status) $('#editRecordStatus').value = status;
});
$('#profileForm').addEventListener('submit', handleProfileSubmit);
$('#signInButton').addEventListener('click', async () => {
  try { state.user = await authService.signIn(); showApp(); await loadDataForUser(); notify(state.user.provider === 'google' ? '已登入 Google 帳號' : '示範登入成功；雲端紀錄需 Firebase 設定'); }
  catch { notify('登入失敗，請重試'); }
});
$('#continueSetup').addEventListener('click', (event) => { const page = event.currentTarget.dataset.go || 'profile'; setPage(page); });

authService.restoreSession().then((user) => {
  state.user = user;
  if (state.user) { showApp(); loadDataForUser().catch((error) => { console.error(error); notify('載入個人資料時發生錯誤'); }); }
  else showLogin();
}).catch((error) => { console.error(error); showLogin(); notify('登入服務載入失敗，請檢查 Firebase 設定'); });
