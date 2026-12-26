import './styles.css';
import { productName } from './product';
import { createSession, examRestricted, practiceInProgress, hasReference, kindNames, statusNames, type Attempt, type MultipleChoiceRule, type Question, type ScoreGroup, type ScoreRules, type TimingRules } from './domain';
import { extractDocumentTitle, parseText, serializeQuestion, titleFromFileName } from './parser';
import { DocumentRecognizer } from './recognition';
import { answerStatus, canSubmit, formatManualMaximum, hasResponse, isAnswered, lockAttempt, manualMaximum, manualScoreRatio, questionPoints } from './scoring';
import { loadDisplayPreferences, loadWorkspace, restoreDocument, saveDisplayPreferences, saveWorkspace } from './storage';
import { modalView, shell, type Modal } from './views';
import { allocateScores } from './allocation';
import { defaultAiSettings, type AiDetail, type AiSettings, type CheckMethods } from './ai-types';
import { aiConfigured, comparisonReference, connectionErrorMessage, answerConflict, applyAiAnswer, restoreAnswerPreference } from './ai';
import type { ScoreEditors } from './score-view';
import providers from '../shared/providers.json';
import { beginPractice, formatTime, timerSeconds } from './timing';
import { captureMotion, playMotion, syncSegments, toggleDetail } from './motion';

document.title = productName;
const loaded = loadWorkspace();
let workspace = loaded.workspace;
let displayPreferences = loadDisplayPreferences(workspace.timing.showTimer);
workspace.timing.showTimer = displayPreferences.showPracticeTimer;
let history = loaded.history;
const root = document.querySelector<HTMLDivElement>('#app')!;
const modalRoot = document.createElement('div');
modalRoot.id = 'modal-root';
document.body.append(modalRoot);
let modal: Modal = null;
let saveTimer: ReturnType<typeof setTimeout>;
let toastTimer: ReturnType<typeof setTimeout>;
let cacheDirty = false;
let openerSelector = '';
const recognizer = new DocumentRecognizer();
let recognitionTimer: ReturnType<typeof setTimeout>;
let composingSource = false;
let aiSettings: AiSettings = { ...defaultAiSettings };
let exerciseVersion = 0;
const aiJobs = new Map<string, string>();
const aiChoices: Extract<NonNullable<Modal>, { type: 'answer-choice' }>[] = [];
let aiConfigurationVersion = 0;
const scoreEditors: ScoreEditors = {};
const modelOptions = new Map<string, string[]>();
const overviewResizeObserver = new ResizeObserver(resizeOverview);
let observedHeading: HTMLElement | null = null;
let modelMenuOpen = false;
let modelMenuFilter = '';
const generatedAt = new WeakMap<Question, number>();
if (workspace.parsedSource) {
  recognizer.update(workspace.parsedSource);
  recognizer.adoptResult({ questions: workspace.questions, failures: workspace.failures, total: workspace.totalQuestions, title: extractDocumentTitle(workspace.parsedSource).title });
}

function notify(message: string): void {
  const toast = document.querySelector<HTMLDivElement>('#toast')!;
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('visible');
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 2500);
}

function cacheNow(): void {
  clearTimeout(saveTimer);
  const result = saveWorkspace(workspace, history);
  history = result.history;
  cacheDirty = false;
  if (!result.healthy) notify('缓存写入失败');
}

function scheduleCache(): void {
  clearTimeout(saveTimer);
  cacheDirty = true;
  saveTimer = setTimeout(cacheNow, 250);
}

function render(top = false, refreshSettings = false): void {
  const motion = captureMotion();
  const active = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  const focus = active?.dataset.focus;
  const selection = active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && ['text', 'search'].includes(active.type)) ? [active.selectionStart, active.selectionEnd] : null;
  const scrollY = window.scrollY;
  const editorStates = new Map([...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-focus]')].map(input => [input.dataset.focus!, { value: input.value, scrollTop: input.scrollTop, scrollLeft: input.scrollLeft, height: input.style.height }]));
  const overviewScroll = document.querySelector('.question-map-scroll')?.scrollTop ?? 0;
  const details = new Map([...root.querySelectorAll<HTMLDetailsElement>('details[data-retain]')].map(element => [element.id, element.open]));
  const settingsDraft = new Map<string, string>();
  const keyInput = document.querySelector<HTMLInputElement>('#api-key');
  const keyState = !refreshSettings && keyInput ? { untouched: keyInput.dataset.keyUntouched, type: keyInput.type } : null;
  if (workspace.page === 'settings' && !refreshSettings) {
    root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('#ai-settings-form input, #ai-settings-form select').forEach(input => {
      const initial = input instanceof HTMLSelectElement ? [...input.options].find(option => option.defaultSelected)?.value ?? input.options[0]?.value : input.defaultValue;
      if (input.value !== initial) settingsDraft.set(input.id, input.value);
    });
  }
  const markup = shell(workspace, history, aiSettings, scoreEditors, displayPreferences);
  const source = root.querySelector<HTMLTextAreaElement>('#source-text');
  if (workspace.page === 'import' && source) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    const nextSource = template.content.querySelector<HTMLTextAreaElement>('#source-text')!;
    if (source.value === nextSource.value) {
      for (const region of template.content.querySelectorAll<HTMLElement>('[data-import-region]')) {
        if (region.dataset.importRegion === 'source') continue;
        root.querySelector(`[data-import-region="${region.dataset.importRegion}"]`)?.replaceWith(region);
      }
    } else root.innerHTML = markup;
  } else root.innerHTML = markup;
  root.inert = Boolean(modal);
  modalRoot.innerHTML = modalView(modal, workspace);
  for (const [id, value] of settingsDraft) { const input = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null; if (input) input.value = value; }
  const nextKey = document.querySelector<HTMLInputElement>('#api-key');
  if (nextKey && keyState) { nextKey.dataset.keyUntouched = keyState.untouched; nextKey.type = keyState.type; updateKeyVisibility(); }
  updateModelOptions();
  updateCheckMethods();
  root.querySelectorAll<HTMLDetailsElement>('details[data-retain]').forEach(element => { if (details.has(element.id)) element.open = details.get(element.id)!; });
  const overview = document.querySelector('.question-map-scroll');
  if (overview) overview.scrollTop = overviewScroll;
  for (const input of document.querySelectorAll<HTMLTextAreaElement>('textarea[data-focus]')) {
    const state = editorStates.get(input.dataset.focus!);
    if (state && input.value === state.value) {
      if (state.height) input.style.height = state.height;
      input.scrollTop = state.scrollTop;
      input.scrollLeft = state.scrollLeft;
    }
  }
  if (focus) {
    const next = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-focus="${CSS.escape(focus)}"]`);
    if (next && !next.closest('[inert]')) {
      next.focus({ preventScroll: true });
      if (selection && selection[0] !== null && selection[1] !== null) next.setSelectionRange(selection[0], selection[1]);
    }
  }
  window.scrollTo({ top: top ? 0 : scrollY, behavior: 'instant' });
  resizeOverview();
  if (workspace.page === 'practice') updateProgress();
  if (document.querySelector('.exam-overlay')) document.querySelector<HTMLElement>('[data-action="begin-exam"]')?.focus();
  playMotion(motion);
}

function resizeOverview(): void {
  const overview = document.querySelector<HTMLElement>('.practice-aside');
  const layout = document.querySelector<HTMLElement>('.practice-layout');
  const heading = document.querySelector<HTMLElement>('.practice-heading');
  if (heading !== observedHeading) {
    overviewResizeObserver.disconnect(); observedHeading = heading;
    if (heading) overviewResizeObserver.observe(heading);
  }
  if (!overview || !layout || !heading) return;
  if (window.matchMedia('(max-width:800px)').matches) {
    overview.style.removeProperty('left'); overview.style.removeProperty('width'); overview.style.removeProperty('top');
    return;
  }
  const top = parseFloat(getComputedStyle(document.querySelector('main')!).paddingTop) + heading.offsetHeight + parseFloat(getComputedStyle(heading).marginBottom);
  overview.style.top = `${top}px`;
  overview.style.setProperty('--overview-top', `${top}px`);
}

function openModal(next: Exclude<Modal, null>): void {
  const active = document.activeElement as HTMLElement;
  if (active.dataset.action) openerSelector = `[data-action="${CSS.escape(active.dataset.action)}"]${active.dataset.id ? `[data-id="${CSS.escape(active.dataset.id)}"]` : ''}`;
  modal = next;
  document.body.classList.add('modal-open');
  render();
  (modalRoot.querySelector('textarea') ?? modalRoot.querySelector<HTMLElement>('.modal'))?.focus();
}

function closeModal(): void {
  if (modal?.type === 'answer-choice') { const run = modal.useSource; modal = null; document.body.classList.remove('modal-open'); run(); advanceAiChoice(); return; }
  modal = null;
  document.body.classList.remove('modal-open');
  render();
  if (openerSelector) document.querySelector<HTMLElement>(openerSelector)?.focus({ preventScroll: true });
  advanceAiChoice();
}

function advanceAiChoice(): void {
  if (!modal && aiChoices.length) openModal(aiChoices.shift()!);
}

function hasAnswers(): boolean {
  return practiceInProgress(workspace) || Boolean(workspace.session && Object.values(workspace.session.attempts).some(attempt => attempt.locked || attempt.response.trim() || attempt.selected.length || attempt.blanks.some(value => value.trim())));
}

function markPracticeStarted(): void {
  const session = workspace.session;
  if (!session || session.startedAt !== null) return;
  beginPractice(session, workspace.timing);
  const navigation = document.querySelector<HTMLButtonElement>('.nav-item[data-action="page-import"]');
  if (navigation) { navigation.disabled = true; navigation.title = '答题中'; }
  tickTimer();
}

function tickTimer(): void {
  const session = workspace.session;
  if (!session || workspace.timing.mode === 'practice' && !workspace.timing.showTimer) return;
  const remaining = timerSeconds(session, workspace.timing);
  const timer = document.querySelector('#practice-timer');
  if (timer) { timer.textContent = formatTime(remaining); timer.closest('.practice-timer')?.classList.toggle('time-warning', workspace.timing.mode !== 'practice' && session.startedAt !== null && remaining <= 60); }
  if (session.deadline !== null && session.finishedAt === null && Date.now() >= session.deadline && !session.submitting) {
    if (modal) { modal = null; document.body.classList.remove('modal-open'); }
    workspace.page = 'practice';
    void submitPractice(true);
  }
}

function setTiming(timing: TimingRules): void {
  if (!Number.isFinite(timing.minutes) || timing.minutes < 1 || timing.minutes > 1440) { notify('时长范围：1 至 1440 分钟'); render(); return; }
  replacePractice(() => { cancelAi(); workspace.timing = timing; workspace.session = null; cacheNow(); render(); });
}

function replacePractice(run: () => void): void {
  if (practiceInProgress(workspace)) return;
  run();
}

function cancelAi(): void {
  exerciseVersion++;
  aiChoices.length = 0;
  if (workspace.session) Object.values(workspace.session.attempts).forEach(attempt => { if (attempt.aiPending) { attempt.aiPending = false; attempt.aiError = 'cancelled'; } });
  for (const id of aiJobs.values()) void window.studyAi?.cancel(id).catch(() => {});
  aiJobs.clear();
}

function freshSession(): void {
  cancelAi();
  workspace.questions.forEach(question => restoreAnswerPreference(question, aiSettings.checkMethods[question.kind] === 'mixed' ? 'source' : aiSettings.answerPriority));
  workspace.session = createSession(workspace.questions);
  workspace.session.answerPriority = aiSettings.answerPriority;
  workspace.questions.forEach(question => {
    const attempt = workspace.session!.attempts[question.id];
    attempt.aiDetail = aiSettings.detail;
    attempt.comparisonRequired = aiSettings.checkMethods[question.kind] === 'mixed' && hasReference(comparisonReference(question));
  });
}

function recognize(): void {
  clearTimeout(recognitionTimer);
  const pendingSource = workspace.source;
  if (pendingSource === workspace.parsedSource) return;
  replacePractice(() => {
    if (workspace.source !== pendingSource) { scheduleRecognition(); return; }
    if (cacheDirty) cacheNow();
    const { result } = recognizer.update(pendingSource);
    const previous = new Map(workspace.questions.map(question => [question.id, question.stem]));
    workspace.rules = { ...workspace.rules, questionPoints: Object.fromEntries(Object.entries(workspace.rules.questionPoints).filter(([id]) => result.questions.some(question => question.id === id && previous.get(id) === question.stem))) };
    cancelAi();
    workspace.questions = result.questions;
    workspace.failures = result.failures;
    workspace.totalQuestions = result.total;
    if (workspace.titleOrigin !== 'manual') {
      if (result.title) { workspace.title = result.title; workspace.titleOrigin = 'source'; }
      else if (workspace.titleOrigin !== 'file') { workspace.title = ''; workspace.titleOrigin = 'empty'; }
    }
    workspace.parsedSource = workspace.source;
    workspace.session = null;
    modal = null;
    document.body.classList.remove('modal-open');
    cacheNow();
    render();
  });
}

function scheduleRecognition(): void {
  clearTimeout(recognitionTimer);
  if (!composingSource) recognitionTimer = setTimeout(recognize, 350);
}

function start(): void {
  if (workspace.source !== workspace.parsedSource) { recognize(); return; }
  if (!workspace.questions.length || workspace.source !== workspace.parsedSource) {
    workspace.page = 'import'; render(true); return;
  }
  const issues = allocateScores(workspace.questions, workspace.rules).issues;
  if (issues.length) { workspace.page = 'import'; render(); notify(issues[0]); return; }
  if (!workspace.session) freshSession();
  workspace.page = 'practice';
  render(true);
}

function updateProgress(): void {
  const session = workspace.session;
  if (!session) return;
  const answered = workspace.questions.filter(question => isAnswered(question, session.attempts[question.id])).length;
  const count = document.querySelector('#progress-count');
  if (count) count.textContent = `${answered} / ${workspace.questions.length}`;
  const bar = document.querySelector<HTMLElement>('#progress-bar');
  if (bar) bar.style.width = `${answered / workspace.questions.length * 100}%`;
  const submit = document.querySelector<HTMLButtonElement>('#submit-practice');
  if (submit) { submit.disabled = session.submitted || session.submitting; submit.textContent = session.submitted ? '已提交' : session.submitting ? '获取答案中' : '提交'; }
  workspace.questions.forEach((question, index) => {
    const button = document.querySelector(`.map-button[data-id="${CSS.escape(question.id)}"]`);
    const status = answerStatus(question, session.attempts[question.id], workspace.multipleChoice);
    if (button) {
      button.className = `map-button ${status}`;
      button.setAttribute('aria-label', `前往第 ${index + 1} 题，${statusNames[status]}`);
    }
  });
}

function clearInspection(attempt: Attempt, id: string): void {
  attempt.inspected = false;
  attempt.checkedRatio = null;
  attempt.aiError = '';
  attempt.comparison = null;
  if (attempt.comparisonRequired) {
    attempt.checked.fill(false);
    const card = document.getElementById(`question-${id}`);
    card?.querySelectorAll('.blank-feedback').forEach(element => element.remove());
    card?.querySelectorAll('.blank-control').forEach(element => element.classList.remove('blank-correct', 'blank-incorrect', 'blank-unfilled', 'blank-pending', 'blank-unavailable'));
  }
  document.querySelector(`#question-${CSS.escape(id)} .answer-result`)?.remove();
  document.querySelector(`#question-${CSS.escape(id)} .ai-error`)?.remove();
}

function setMultipleChoice(rule: MultipleChoiceRule): void {
  if (!Number.isFinite(rule.percentage) || rule.percentage < 0 || rule.percentage > 100) { notify('得分比例范围：0 至 100%'); render(); return; }
  replacePractice(() => {
    cancelAi();
    workspace.multipleChoice = { ...rule, percentage: Math.round(rule.percentage * 100) / 100 };
    workspace.session = null;
    modal = null;
    document.body.classList.remove('modal-open');
    cacheNow(); render();
  });
}

function setRules(rules: ScoreRules): void {
  const numbers = [...Object.values(rules.groupTotals), ...Object.values(rules.separateTotals), ...Object.values(rules.questionPoints)];
  if (numbers.some(value => value !== null && (!Number.isFinite(value) || value < 0 || value > 100000)) || rules.total !== null && (!Number.isFinite(rules.total) || rules.total < 0.01 || rules.total > 100000)) { notify('分值范围：0 至 100000，试卷满分须大于零'); render(); return; }
  replacePractice(() => {
    cancelAi();
    workspace.rules = rules;
    workspace.session = null;
    modal = null;
    document.body.classList.remove('modal-open');
    cacheNow(); render();
  });
}

async function requestAi(question: Question, intent: 'check' | 'answer' | 'analysis' | 'submit'): Promise<boolean> {
  const session = workspace.session;
  const attempt = session?.attempts[question.id];
  if (!session || !attempt || attempt.aiPending) return false;
  if (intent === 'analysis' && attempt.comparisonRequired && !attempt.comparison && hasResponse(question, attempt)) {
    if (!await requestAi(question, 'check') || workspace.session !== session) return false;
  }
  const version = exerciseVersion;
  const wasLocked = attempt.locked;
  const missing = !hasReference(question);
  const comparing = attempt.comparisonRequired && intent !== 'analysis';
  const reference = comparing ? comparisonReference(question) : question;
  attempt.aiDetail = aiSettings.detail;
  const snapshot = { selected: [...attempt.selected], blanks: [...attempt.blanks], response: attempt.response };
  const task = comparing ? 'compare' : missing ? question.kind === 'short-answer' && hasResponse(question, attempt) ? 'grade' : 'solve' : 'explain';
  const id = crypto.randomUUID();
  aiJobs.set(question.id, id);
  attempt.aiPending = true; attempt.aiError = '';
  render();
  try {
    const reusable = intent === 'analysis' && question.ai && !question.ai.comparison && generatedAt.get(question) === aiConfigurationVersion &&
      (attempt.aiDetail === 'answer' || question.ai.detail === attempt.aiDetail) &&
      (question.ai.attemptKey === 'null' || question.ai.attemptKey === JSON.stringify(snapshot));
    const response = reusable ? { ...question.ai!, cached: true } : await window.studyAi?.run({ id, task, detail: intent === 'check' || intent === 'submit' ? 'answer' : attempt.aiDetail,
      question: { kind: reference.kind, stem: reference.stem, options: reference.options, correctOptions: reference.correctOptions, correctJudgment: reference.correctJudgment, blanks: reference.blanks, referenceAnswer: reference.referenceAnswer },
      attempt: task === 'solve' ? null : snapshot,
    }) ?? { ok: false as const, error: 'configuration' as const };
    if (version !== exerciseVersion || workspace.session !== session) return false;
    attempt.aiPending = false; aiJobs.delete(question.id);
    if (!response.ok) {
      attempt.aiError = response.error; attempt.inspected = true;
      if (intent === 'answer') attempt.revealed = true;
      render(); return false;
    }
    question.ai = response;
    generatedAt.set(question, aiConfigurationVersion);
    const finish = (useAi: boolean): void => {
      if (version !== exerciseVersion || workspace.session !== session) return;
      const replacing = missing || useAi && !wasLocked;
      if (replacing && answerConflict({ ...question, sourceAnswer: undefined }, response)) attempt.checkedRatio = null;
      const suggestedRatio = response.gradeRatio ?? attempt.checkedRatio;
      if (comparing) {
        attempt.comparison = response.comparison ?? null;
        Object.assign(question, { correctOptions: reference.correctOptions, correctJudgment: reference.correctJudgment, blanks: reference.blanks, referenceAnswer: reference.referenceAnswer });
      } else if (missing || useAi && !wasLocked && !attempt.comparisonRequired) applyAiAnswer(question);
      if (intent === 'check') {
        attempt.inspected = true;
        attempt.checked = question.blanks.map(() => true);
        attempt.checkedRatio = comparing && !['blank', 'short-answer'].includes(question.kind) ? null : response.gradeRatio;
      } else {
        if ((missing || comparing) && wasLocked && attempt.gradedRatio === null) attempt.locked = false;
        lockAttempt(question, attempt, workspace.multipleChoice);
        if (intent === 'answer' || (intent === 'submit' || intent === 'analysis') && question.kind === 'short-answer' && attempt.gradedRatio === null) attempt.revealed = true;
        attempt.aiVisible = intent === 'analysis';
        if (question.kind === 'short-answer' && attempt.gradedRatio === null && suggestedRatio !== null && response.attemptKey === JSON.stringify(snapshot)) {
          attempt.manualScore = String(manualMaximum(questionPoints(workspace.questions, workspace.rules, question)) * suggestedRatio);
        }
      }
      recognizer.adoptResult({ questions: workspace.questions, failures: workspace.failures, total: workspace.totalQuestions, title: extractDocumentTitle(workspace.parsedSource).title });
      cacheNow(); render();
    };
    if (!comparing && !attempt.comparisonRequired && !missing && !wasLocked && session.answerPriority === 'ask' && answerConflict(question, response)) {
      const choice = { type: 'answer-choice' as const, useAi: () => finish(true), useSource: () => finish(false) };
      if (modal) aiChoices.push(choice); else openModal(choice);
    } else finish(session.answerPriority === 'ai');
    return true;
  } catch {
    if (version === exerciseVersion && workspace.session === session) {
      attempt.aiPending = false; attempt.aiError = 'network'; attempt.inspected = true; aiJobs.delete(question.id); render();
    }
    return false;
  }
}

async function submitPractice(automatic = false): Promise<void> {
  const session = workspace.session;
  if (!session || session.submitted || session.submitting) return;
  if (workspace.timing.mode === 'exam' && session.startedAt === null) return;
  if (aiJobs.size) cancelAi();
  session.finishedAt ??= Date.now();
  session.autoSubmitted ||= automatic;
  session.submitting = true;
  const missing = workspace.questions.filter(question => {
    const attempt = session.attempts[question.id];
    return hasResponse(question, attempt) && (!hasReference(question) || attempt.comparisonRequired && !attempt.comparison);
  });
  workspace.questions.forEach(question => lockAttempt(question, session.attempts[question.id], workspace.multipleChoice));
  render();
  await Promise.all(missing.map(question => requestAi(question, 'submit')));
  if (workspace.session !== session) return;
  session.submitting = false;
  if (canSubmit(workspace.questions, session) || automatic) {
    session.submitted = true;
    workspace.questions.forEach(question => { if (question.kind === 'short-answer' && session.attempts[question.id].gradedRatio === null) session.attempts[question.id].revealed = true; });
    render(true); return;
  }
  const written = workspace.questions.filter(question => question.kind === 'short-answer' && hasReference(question) && session.attempts[question.id].gradedRatio === null);
  written.forEach(question => { session.attempts[question.id].revealed = true; });
  render();
  const pending = written[0] ?? workspace.questions.find(question => session.attempts[question.id].aiError);
  if (pending) document.querySelector(`#question-${CSS.escape(pending.id)}`)?.scrollIntoView({ block: 'start' });
  notify(written.length ? `请确认 ${written.length} 道简答题得分` : '存在答案获取失败的题目');
}

async function saveAiSettings(testConnection = false): Promise<boolean> {
  if (!window.studyAi) return false;
  const value = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)?.value ?? '';
  const checkMethods = Object.fromEntries(Object.keys(kindNames).map(kind => [kind, value(`check-method-${kind}`)])) as CheckMethods;
  const savedKey = document.querySelector<HTMLInputElement>('#api-key')?.dataset.keyUntouched === 'true';
  const next = { provider: value('ai-provider'), baseUrl: value('api-base'), apiKey: savedKey ? '' : value('api-key'), model: value('ai-model'), detail: value('ai-detail') as AiDetail, answerPriority: value('answer-priority') as AiSettings['answerPriority'], checkMethods };
  const methodsChanged = JSON.stringify(next.checkMethods) !== JSON.stringify(aiSettings.checkMethods);
  const run = async (): Promise<boolean> => {
    try {
      const priorityChanged = next.answerPriority !== aiSettings.answerPriority;
      aiSettings = await window.studyAi!.saveSettings(next);
      aiConfigurationVersion++;
      cancelAi();
      const deferRules = practiceInProgress(workspace) && (priorityChanged || methodsChanged);
      if ((priorityChanged || methodsChanged) && !deferRules) { workspace.session = null; workspace.questions.forEach(question => restoreAnswerPreference(question, aiSettings.checkMethods[question.kind] === 'mixed' ? 'source' : aiSettings.answerPriority)); cacheNow(); }
      modal = null; document.body.classList.remove('modal-open'); render(false, true);
      const status = document.querySelector('#settings-status');
      if (status) status.textContent = deferRules ? '设置已保存，检查方法和答案策略用于下次练习' : '设置已保存';
      if (testConnection) {
        if (status) status.textContent = '检查连接中';
        const result = await window.studyAi!.checkConnection();
        const current = document.querySelector('#settings-status');
        if (current) current.textContent = result.ok ? '连接通过' : `连接失败，${connectionErrorMessage(result.error, result.reason)}`;
        const diagnostic = document.querySelector<HTMLElement>('#connection-error');
        if (diagnostic && !result.ok && result.diagnostic) { diagnostic.textContent = result.diagnostic; diagnostic.hidden = false; }
      }
      return true;
    } catch (error) {
      const status = document.querySelector('#settings-status');
      if (status) status.textContent = testConnection ? '连接失败，请检查 API 地址与密钥' : '设置保存失败，请检查 API 地址与密钥';
      const diagnostic = document.querySelector<HTMLElement>('#connection-error');
      if (diagnostic) { diagnostic.textContent = error instanceof Error ? error.message : String(error); diagnostic.hidden = false; }
      return false;
    }
  };
  return await run();
}

function updateKeyVisibility(): void {
  const input = document.querySelector<HTMLInputElement>('#api-key');
  const button = document.querySelector<HTMLElement>('[data-action="toggle-api-key"]');
  if (!input || !button) return;
  const visible = input.type === 'text';
  button.textContent = visible ? '隐藏' : '显示';
  button.setAttribute('aria-label', visible ? '隐藏 API Key' : '显示 API Key');
  button.setAttribute('aria-pressed', String(visible));
}

function updateModelOptions(): void {
  const input = document.querySelector<HTMLInputElement>('#api-base');
  const model = document.querySelector<HTMLInputElement>('#ai-model');
  const list = document.querySelector<HTMLElement>('#ai-model-options');
  if (!input || !list || !model) return;
  const models = modelOptions.get(input.value) ?? [];
  const filtered = models.filter(id => id.toLowerCase().includes(modelMenuFilter.toLowerCase()));
  list.replaceChildren(...filtered.map(id => {
    const option = document.createElement('button'); option.type = 'button'; option.textContent = id;
    option.dataset.action = 'select-model'; option.dataset.model = id; option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(id === model.value));
    return option;
  }));
  if (!filtered.length) { const empty = document.createElement('span'); empty.textContent = '查无匹配模型'; list.append(empty); }
  const open = modelMenuOpen && models.length > 0;
  list.hidden = !open; model.setAttribute('aria-expanded', String(open));
  const toggle = document.querySelector<HTMLButtonElement>('[data-action="toggle-models"]');
  if (toggle) toggle.disabled = models.length === 0;
}

function updateCheckMethods(): void {
  document.querySelectorAll<HTMLElement>('.check-method-row').forEach(row => {
    const value = row.querySelector<HTMLSelectElement>('select')?.value;
    row.querySelectorAll<HTMLElement>('[data-method]').forEach(button => {
      const selected = button.dataset.method === value;
      button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected));
    });
  });
  syncSegments();
}

function readFile(): void {
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = '.txt,.md,.text,text/plain,text/markdown';
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { notify('文件上限：2 MB'); return; }
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let text: string;
      if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(buffer);
      else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(buffer);
      else {
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
        catch { text = new TextDecoder('gb18030').decode(buffer); }
      }
      workspace.source = text.replace(/^\uFEFF/, '');
      workspace.cacheId = null;
      const sourceTitle = extractDocumentTitle(workspace.source).title;
      workspace.title = sourceTitle || titleFromFileName(file.name);
      workspace.titleOrigin = sourceTitle ? 'source' : workspace.title ? 'file' : 'empty';
      render();
      scheduleRecognition();
    } catch { notify('文件读取失败'); }
  });
  picker.click();
}

document.addEventListener('click', async event => {
  const target = event.target as HTMLElement;
  const summary = target.closest('details.question-scoring > summary');
  if (summary?.parentElement instanceof HTMLDetailsElement) { event.preventDefault(); toggleDetail(summary.parentElement); return; }
  if (!target.closest('.model-combobox') && !target.closest('[data-action="list-models"]')) { modelMenuOpen = false; updateModelOptions(); }
  if (target.id === 'ai-model') { modelMenuOpen = true; modelMenuFilter = ''; updateModelOptions(); }
  const button = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!button || button.hasAttribute('disabled')) return;
  tickTimer();
  event.preventDefault();
  const { action, id = '', index = '0', key = '' } = button.dataset;
  const question = workspace.questions.find(item => item.id === id);
  const failed = workspace.failures.find(item => item.id === id);
  const attempt = workspace.session?.attempts[id];
  switch (action) {
    case 'page-import': if (!practiceInProgress(workspace)) { workspace.page = 'import'; render(true); } break;
    case 'page-settings': workspace.page = 'settings'; render(true); break;
    case 'page-practice': case 'start': start(); break;
    case 'begin-exam': if (workspace.timing.mode === 'exam' && workspace.session?.startedAt === null) { markPracticeStarted(); render(); } break;
    case 'timing-mode': if (['practice', 'timed', 'exam'].includes(button.dataset.mode ?? '') && button.dataset.mode !== workspace.timing.mode) setTiming({ ...workspace.timing, mode: button.dataset.mode as TimingRules['mode'] }); break;
    case 'help': openModal({ type: 'help' }); break;
    case 'help-section': if (modal?.type === 'help') { modal.section = button.dataset.section; render(); } break;
    case 'failures': if (workspace.failures.length) openModal({ type: 'failures' }); break;
    case 'close-modal': closeModal(); break;
    case 'confirm': if (modal?.type === 'confirm') {
      const run = modal.run;
      modal = null; document.body.classList.remove('modal-open'); render(); run();
    } break;
    case 'ai-use-source': case 'ai-use-answer': if (modal?.type === 'answer-choice') { const run = action === 'ai-use-answer' ? modal.useAi : modal.useSource; modal = null; document.body.classList.remove('modal-open'); run(); advanceAiChoice(); } break;
    case 'save-ai-settings': await saveAiSettings(); break;
    case 'test-ai': await saveAiSettings(true); break;
    case 'toggle-models': modelMenuOpen = !modelMenuOpen; modelMenuFilter = ''; updateModelOptions(); break;
    case 'select-model': {
      const model = document.querySelector<HTMLInputElement>('#ai-model');
      if (model) { model.value = button.dataset.model ?? ''; model.focus(); }
      modelMenuOpen = false; modelMenuFilter = ''; updateModelOptions(); break;
    }
    case 'check-method': {
      const select = document.querySelector<HTMLSelectElement>(`#check-method-${CSS.escape(button.dataset.kind ?? '')}`);
      if (!select || !['reference', 'mixed'].includes(button.dataset.method ?? '')) break;
      select.value = button.dataset.method!;
      button.parentElement?.querySelectorAll<HTMLElement>('[data-method]').forEach(item => {
        const selected = item.dataset.method === select.value;
        item.classList.toggle('selected', selected); item.setAttribute('aria-pressed', String(selected));
      });
      syncSegments();
      break;
    }
    case 'toggle-api-key': {
      const input = document.querySelector<HTMLInputElement>('#api-key');
      if (!input || !window.studyAi) break;
      if (input.type === 'password') {
        try {
          if (input.dataset.keyUntouched === 'true') input.value = await window.studyAi.revealKey();
          input.type = 'text';
        } catch { notify('密钥读取失败'); }
      } else input.type = 'password';
      updateKeyVisibility(); break;
    }
    case 'provider-link': await window.studyAi?.openProviderPage(button.dataset.provider ?? '', button.dataset.link === 'keys' ? 'keys' : 'docs'); break;
    case 'list-models': {
      if (!await saveAiSettings() || !window.studyAi) break;
      const status = document.querySelector('#settings-status');
      if (status) status.textContent = '获取模型中';
      const result = await window.studyAi.listModels();
      if (result.ok) {
        modelOptions.set(aiSettings.baseUrl, result.models); modelMenuOpen = true; modelMenuFilter = ''; updateModelOptions();
        if (status) status.textContent = result.models.length ? '请选择模型' : '模型列表为空，可填写模型 ID';
        document.querySelector<HTMLElement>('#ai-model')?.focus();
      } else {
        if (status) status.textContent = '获取模型失败，可填写模型 ID';
        const diagnostic = document.querySelector<HTMLElement>('#connection-error');
        if (diagnostic) { diagnostic.textContent = result.diagnostic ?? connectionErrorMessage(result.error); diagnostic.hidden = false; }
      }
      break;
    }
    case 'clear-api-key': if (window.studyAi) { try { cancelAi(); aiSettings = await window.studyAi.saveSettings({ clearKey: true }); aiConfigurationVersion++; render(false, true); } catch { notify('密钥清除失败'); } } break;
    case 'ai-explain': if (question && aiConfigured(aiSettings) && !examRestricted(workspace)) { markPracticeStarted(); await requestAi(question, 'analysis'); } break;
    case 'cancel-ai': { const job = aiJobs.get(id); if (job) await window.studyAi?.cancel(job); break; }
    case 'file': readFile(); break;
    case 'edit': if (workspace.page === 'import' && (question || failed)) openModal({ type: 'edit', id, text: question ? serializeQuestion(question) : failed!.source, error: '' }); break;
    case 'save-edit': {
      if (modal?.type !== 'edit') break;
      const result = parseText(modal.text);
      if (result.questions.length !== 1 || result.failures.length) { modal.error = '识别失败'; render(); modalRoot.querySelector<HTMLTextAreaElement>('textarea')?.focus(); break; }
      const editedId = modal.id;
      const original = workspace.questions.find(item => item.id === editedId) ?? workspace.failures.find(item => item.id === editedId);
      if (!original) break;
      const replacement = { ...result.questions[0], id: original.id, number: original.number };
      replacePractice(() => {
        cancelAi();
        workspace.questions = [...workspace.questions.filter(item => item.id !== editedId), replacement].sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
        workspace.failures = workspace.failures.filter(item => item.id !== editedId);
        workspace.session = null;
        workspace.page = 'import';
        recognizer.adoptResult({ questions: workspace.questions, failures: workspace.failures, total: workspace.totalQuestions, title: extractDocumentTitle(workspace.parsedSource).title });
        cacheNow(); closeModal();
      });
      break;
    }
    case 'scoring-mode': if (button.dataset.mode !== workspace.rules.mode) setRules({ ...workspace.rules, mode: button.dataset.mode === 'count' ? 'count' : 'points' }); break;
    case 'select-score-question': {
      const group = button.dataset.group as ScoreGroup;
      scoreEditors[group] = { query: '', id }; render(); break;
    }
    case 'clear-question-score': {
      const points = { ...workspace.rules.questionPoints }; delete points[id];
      setRules({ ...workspace.rules, questionPoints: points }); break;
    }
    case 'choose':
      if (!question || !attempt || attempt.locked || attempt.aiPending || workspace.session!.submitted) break;
      attempt.selected = question.kind === 'multiple' ? attempt.selected.includes(key) ? attempt.selected.filter(value => value !== key) : [...attempt.selected, key] : [key];
      if (attempt.selected.length) markPracticeStarted();
      attempt.inspected = false;
      attempt.checkedRatio = null; attempt.aiError = ''; attempt.comparison = null;
      render(); break;
    case 'check-question':
      if (!question || !attempt || attempt.locked || attempt.aiPending || workspace.session!.submitted || examRestricted(workspace)) break;
      if ((!hasReference(question) || attempt.comparisonRequired) && hasResponse(question, attempt)) { await requestAi(question, 'check'); break; }
      attempt.inspected = true;
      attempt.checked = question.blanks.map(() => true);
      render(); break;
    case 'check-blank':
      if (!question || !attempt || attempt.locked || attempt.aiPending || workspace.session!.submitted || examRestricted(workspace)) break;
      if ((!hasReference(question) || attempt.comparisonRequired) && hasResponse(question, attempt)) { await requestAi(question, 'check'); break; }
      attempt.checked[Number(index)] = true;
      attempt.inspected = attempt.checked.every(Boolean);
      render(); break;
    case 'reveal': if (attempt && question && !attempt.aiPending && !examRestricted(workspace)) {
      markPracticeStarted();
      if ((!hasReference(question) || attempt.comparisonRequired && !attempt.comparison && hasResponse(question, attempt)) && !attempt.revealed) { await requestAi(question, 'answer'); break; }
      lockAttempt(question, attempt, workspace.multipleChoice); attempt.revealed = !attempt.revealed;
      if (question.kind === 'short-answer' && attempt.gradedRatio === null && question.ai?.gradeRatio !== null && question.ai?.attemptKey === JSON.stringify({ selected: attempt.selected, blanks: attempt.blanks, response: attempt.response })) attempt.manualScore = String(manualMaximum(questionPoints(workspace.questions, workspace.rules, question)) * question.ai!.gradeRatio!);
      render();
    } break;
    case 'grade-written': {
      if (!question || question.kind !== 'short-answer' || !attempt || !attempt.locked || attempt.gradedRatio !== null || workspace.session!.submitted && !workspace.session!.autoSubmitted) break;
      const points = questionPoints(workspace.questions, workspace.rules, question);
      const earned = Number(attempt.manualScore);
      const ratio = manualScoreRatio(points, earned);
      if (!attempt.manualScore.trim() || ratio === null) { notify(`评分范围：0 至 ${formatManualMaximum(points)} 分`); break; }
      attempt.gradedRatio = ratio;
      render();
      break;
    }
    case 'jump': document.querySelector(`#question-${CSS.escape(id)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); break;
    case 'submit':
      if (examRestricted(workspace)) {
        const unfilled = workspace.questions.filter(item => !isAnswered(item, workspace.session!.attempts[item.id])).length;
        openModal({ type: 'confirm', title: '确认交卷？', message: unfilled ? `还有 ${unfilled} 题未填。交卷后查看成绩与解析。` : '交卷后查看成绩与解析。', confirmLabel: '确认交卷', run: () => { void submitPractice(); } });
      } else await submitPractice();
      break;
    case 'restart': {
      const run = () => { freshSession(); modal = null; document.body.classList.remove('modal-open'); render(true); };
      if (hasAnswers()) openModal({ type: 'confirm', title: '重新练习？', message: '当前作答将清空。', confirmLabel: '重新练习', run }); else run();
      break;
    }
  }
});

document.addEventListener('input', event => {
  const input = event.target as HTMLInputElement | HTMLTextAreaElement;
  if (input.id === 'source-text') {
    if (!input.value.trim()) workspace.cacheId = null;
    workspace.source = input.value;
    document.querySelector('#source-count')!.textContent = `${input.value.length.toLocaleString('zh-CN')} 字`;
    const startButton = document.querySelector<HTMLButtonElement>('[data-action="start"]');
    if (startButton) startButton.disabled = !workspace.questions.length || workspace.source !== workspace.parsedSource;
    const status = document.querySelector<HTMLButtonElement>('.recognition-status');
    if (status && workspace.source !== workspace.parsedSource) { status.disabled = true; status.setAttribute('aria-busy', 'true'); }
    scheduleRecognition();
  } else if (input.id === 'api-key') {
    input.dataset.keyUntouched = 'false';
  } else if (input.id === 'ai-model') {
    modelMenuOpen = true; modelMenuFilter = input.value; updateModelOptions();
  } else if (input.dataset.scoreSearch) {
    scoreEditors[input.dataset.scoreSearch as ScoreGroup] = { query: input.value, id: '' }; render();
  } else if (input.id === 'practice-title') { workspace.title = input.value; workspace.titleOrigin = 'manual'; if (workspace.source === workspace.parsedSource) scheduleCache(); }
  else if (input.id === 'edit-text' && modal?.type === 'edit') modal.text = input.value;
  else if (input.dataset.blank && workspace.session && !workspace.session.submitted) {
    const attempt = workspace.session.attempts[input.dataset.blank];
    if (attempt.locked || attempt.aiPending) return;
    const index = Number(input.dataset.index);
    attempt.blanks[index] = input.value;
    if (input.value.trim()) markPracticeStarted();
    attempt.checked[index] = false;
    clearInspection(attempt, input.dataset.blank);
    input.closest('.blank-control')?.classList.remove('blank-correct', 'blank-incorrect', 'blank-unfilled');
    input.closest('.blank-block')?.querySelector('.blank-feedback')?.remove();
    updateProgress();
  } else if (input.dataset.response && workspace.session && !workspace.session.submitted) {
    const attempt = workspace.session.attempts[input.dataset.response];
    if (!attempt.locked && !attempt.aiPending) { attempt.response = input.value; if (input.value.trim()) markPracticeStarted(); clearInspection(attempt, input.dataset.response); updateProgress(); }
  } else if (input.dataset.manual && workspace.session && (!workspace.session.submitted || workspace.session.autoSubmitted)) {
    const attempt = workspace.session.attempts[input.dataset.manual];
    if (attempt.locked && attempt.gradedRatio === null) attempt.manualScore = input.value;
  }
});

document.addEventListener('beforeinput', event => {
  const input = event.target as HTMLTextAreaElement | HTMLInputElement;
  const update = event as InputEvent;
  const session = workspace.session;
  if ((input.dataset.blank || input.dataset.response) && session?.deadline !== null && session?.deadline !== undefined && session.finishedAt === null && Date.now() >= session.deadline) { event.preventDefault(); tickTimer(); return; }
  if (input.id === 'api-key' && input.dataset.keyUntouched === 'true' && input.type === 'password') {
    input.value = ''; input.dataset.keyUntouched = 'false'; input.setSelectionRange(0, 0);
  }
  if (input.id === 'source-text' && input.value && input.selectionStart === 0 && input.selectionEnd === input.value.length && update.data && !update.data.startsWith(input.value)) workspace.cacheId = null;
});

document.addEventListener('change', async event => {
  const input = event.target as HTMLInputElement;
  if (input.id === 'ai-provider') {
    const provider = providers.find(item => item.id === input.value);
    if (!provider) return;
    const base = document.querySelector<HTMLInputElement>('#api-base')!;
    const model = document.querySelector<HTMLInputElement>('#ai-model')!;
    const apiKey = document.querySelector<HTMLInputElement>('#api-key')!;
    base.value = provider.baseUrl;
    model.value = ''; model.placeholder = provider.modelHint;
    apiKey.value = ''; apiKey.dataset.keyUntouched = 'false'; apiKey.type = 'password'; updateKeyVisibility();
    document.querySelectorAll<HTMLElement>('[data-action="provider-link"]').forEach(link => { link.dataset.provider = provider.id; link.hidden = !provider[link.dataset.link === 'keys' ? 'keys' : 'docs']; });
    updateModelOptions();
  } else if (input.id === 'show-practice-timer') {
    displayPreferences = { showPracticeTimer: input.checked };
    workspace.timing.showTimer = input.checked;
    if (!saveDisplayPreferences(displayPreferences)) notify('设置保存失败');
  } else if (input.id === 'timing-minutes') {
    setTiming({ ...workspace.timing, minutes: Number(input.value) });
  } else if (input.dataset.scoreGroup) {
    const group = input.dataset.scoreGroup as ScoreGroup;
    const field = workspace.rules.combined ? 'groupTotals' : 'separateTotals';
    setRules({ ...workspace.rules, [field]: { ...workspace.rules[field], [group]: input.value.trim() ? Number(input.value) : null } });
  } else if (input.id === 'scoring-scope') {
    setRules({ ...workspace.rules, combined: input.value === 'combined' });
  } else if (input.id === 'total-score') {
    setRules({ ...workspace.rules, total: input.value.trim() ? Number(input.value) : null });
  } else if (input.dataset.questionScore) {
    const points = { ...workspace.rules.questionPoints };
    if (input.value.trim()) points[input.dataset.questionScore] = Number(input.value); else delete points[input.dataset.questionScore];
    setRules({ ...workspace.rules, questionPoints: points });
  } else if (input.dataset.scoreQuestion) {
    const group = input.dataset.scoreQuestion as ScoreGroup;
    scoreEditors[group] = { query: scoreEditors[group]?.query ?? '', id: input.value }; render();
  } else if (input.id === 'practice-ai-detail' && ['answer', 'brief', 'detailed'].includes(input.value)) {
    const previous = aiSettings.detail;
    aiSettings = { ...aiSettings, detail: input.value as AiDetail };
    try { if (window.studyAi) await window.studyAi.saveSettings({ detail: aiSettings.detail }); }
    catch { aiSettings.detail = previous; render(); notify('解析设置保存失败'); }
  } else if (input.id === 'multiple-mode') {
    setMultipleChoice({ ...workspace.multipleChoice, mode: input.value === 'fixed' ? 'fixed' : 'proportional' });
  } else if (input.id === 'multiple-percentage') {
    if (Number(input.value) !== workspace.multipleChoice.percentage) setMultipleChoice({ ...workspace.multipleChoice, percentage: Number(input.value) });
  } else if (input.id === 'recent-documents') {
    const entry = history.find(item => item.id === input.value);
    if (entry) replacePractice(() => {
      cancelAi();
      clearTimeout(recognitionTimer);
      if (cacheDirty) cacheNow();
      workspace = restoreDocument(entry);
      workspace.timing.showTimer = displayPreferences.showPracticeTimer;
      recognizer.reset(); recognizer.update(workspace.parsedSource);
      recognizer.adoptResult({ questions: workspace.questions, failures: workspace.failures, total: workspace.totalQuestions, title: extractDocumentTitle(workspace.parsedSource).title });
      cacheNow(); modal = null; document.body.classList.remove('modal-open'); render(true);
    });
  }
});

document.addEventListener('compositionstart', event => {
  if ((event.target as HTMLElement).id === 'source-text') { composingSource = true; clearTimeout(recognitionTimer); }
});
document.addEventListener('compositionend', event => {
  if ((event.target as HTMLElement).id === 'source-text') { composingSource = false; scheduleRecognition(); }
});

document.addEventListener('keydown', event => {
  const modelInput = document.querySelector<HTMLInputElement>('#ai-model');
  if (modelInput && event.target === modelInput && event.key === 'ArrowDown') {
    event.preventDefault(); modelMenuOpen = true; updateModelOptions(); document.querySelector<HTMLElement>('#ai-model-options button')?.focus(); return;
  }
  if ((event.target as HTMLElement).closest('#ai-model-options') && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    const options = [...document.querySelectorAll<HTMLElement>('#ai-model-options button')];
    const position = options.indexOf(event.target as HTMLElement);
    options[(position + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus(); return;
  }
  if (event.key === 'Escape' && modelMenuOpen) { event.preventDefault(); modelMenuOpen = false; updateModelOptions(); modelInput?.focus(); return; }
  if (event.key === 'Escape' && modal) { event.preventDefault(); closeModal(); }
  if (event.key === 'Tab' && modal) {
    const focusable = [...modalRoot.querySelectorAll<HTMLElement>('button, textarea, input, [tabindex="0"]')];
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === modalRoot.querySelector('.modal'))) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
});
window.addEventListener('beforeunload', () => { clearTimeout(recognitionTimer); if (cacheDirty) cacheNow(); });
window.addEventListener('resize', resizeOverview);
window.setInterval(tickTimer, 1000);
document.addEventListener('visibilitychange', tickTimer);
if (window.studyAi) void window.studyAi.getSettings().then(settings => { aiSettings = settings; if (!workspace.session) workspace.questions.forEach(question => restoreAnswerPreference(question, settings.answerPriority)); if (workspace.page === 'settings' || workspace.page === 'practice') render(); }).catch(() => {});
if (workspace.cacheId) cacheNow();
render();
if (loaded.warning) notify(loaded.warning);
