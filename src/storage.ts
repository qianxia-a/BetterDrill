import { defaultMultipleChoiceRule, defaultTimingRules, groupOf, newWorkspace, scoreGroups, type CachedDocument, type MultipleChoiceRule, type Question, type RecognitionFailure, type ScoreRules, type TimingRules, type TitleOrigin, type Workspace } from './domain';
import { extractDocumentTitle, parseText, titleFromFileName } from './parser';
import { validAiResult } from './ai';
import type { DisplayPreferences } from './domain';

const storageKey = 'shiti.question-cache.v2';
const legacyStorageKey = 'shiti.workspace.v1';
const preferencesKey = 'shiti.preferences.v1';

export function loadDisplayPreferences(fallback = true): DisplayPreferences {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(preferencesKey) || 'null');
    if (isRecord(value) && typeof value.showPracticeTimer === 'boolean') return { showPracticeTimer: value.showPracticeTimer };
  } catch { /* The existing document setting supplies the initial preference. */ }
  return { showPracticeTimer: fallback };
}

export function saveDisplayPreferences(preferences: DisplayPreferences): boolean {
  try { localStorage.setItem(preferencesKey, JSON.stringify(preferences)); return true; }
  catch { return false; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isQuestion(value: unknown): value is Question {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && typeof value.number === 'string' &&
    ['single', 'multiple', 'judgment', 'blank', 'short-answer'].includes(String(value.kind)) &&
    typeof value.stem === 'string' && typeof value.explanation === 'string' &&
    (value.referenceAnswer === undefined || typeof value.referenceAnswer === 'string') &&
    (value.kind !== 'short-answer' || typeof value.referenceAnswer === 'string') &&
    Array.isArray(value.options) && value.options.every(option => isRecord(option) && typeof option.key === 'string' && typeof option.text === 'string') &&
    Array.isArray(value.correctOptions) && value.correctOptions.every(key => typeof key === 'string') &&
    (value.correctJudgment === null || typeof value.correctJudgment === 'boolean') &&
    Array.isArray(value.blanks) && value.blanks.every(answers => Array.isArray(answers) && answers.every(answer => typeof answer === 'string'));
}

function isFailure(value: unknown): value is RecognitionFailure {
  return isRecord(value) && typeof value.id === 'string' && typeof value.number === 'string' && typeof value.source === 'string';
}

function readRules(value: unknown, questions: Question[]): ScoreRules {
  const rules = newWorkspace().rules;
  if (!isRecord(value)) return rules;
  const valid = (item: unknown): item is number => typeof item === 'number' && Number.isFinite(item) && item >= 0 && item <= 100000;
  if (value.mode === 'points' || value.mode === 'count') {
    rules.mode = value.mode;
    rules.combined = value.combined === true;
    rules.total = valid(value.total) && value.total > 0 ? value.total : null;
    if (isRecord(value.groupTotals)) for (const group of scoreGroups) rules.groupTotals[group] = valid(value.groupTotals[group]) ? value.groupTotals[group] as number : null;
    if (isRecord(value.separateTotals)) for (const group of scoreGroups) rules.separateTotals[group] = valid(value.separateTotals[group]) ? value.separateTotals[group] as number : null;
    if (isRecord(value.questionPoints)) for (const question of questions) if (valid(value.questionPoints[question.id])) rules.questionPoints[question.id] = value.questionPoints[question.id] as number;
    if (value.version !== 2 && rules.total === null && Object.values(rules.groupTotals).every(total => total === null) && !Object.keys(rules.questionPoints).length) {
      const choice = rules.separateTotals.choice, judgment = rules.separateTotals.judgment;
      const choices = questions.filter(question => groupOf(question) === 'choice').length;
      const judgments = questions.filter(question => groupOf(question) === 'judgment').length;
      // The former migration split one objective budget into two fractional budgets.
      if (choice !== null && judgment !== null && choices && judgments && (!Number.isInteger(choice) || !Number.isInteger(judgment))) {
        const unit = choice / choices;
        const oldQuestionRule = Math.abs(unit - judgment / judgments) < 1e-8 && Math.abs(unit * 100 - Math.round(unit * 100)) < 1e-8;
        const oldTotalRule = Math.abs(choice + judgment - 100) < 1e-8 && Math.abs(unit - judgment / judgments) < 1e-8;
        if (oldQuestionRule || oldTotalRule) { rules.separateTotals.choice = null; rules.separateTotals.judgment = null; }
      }
    }
  } else {
    for (const group of scoreGroups) {
      const oldGroup = group === 'choice' || group === 'judgment' ? 'objective' : group;
      const rule = value[oldGroup];
      if (!isRecord(rule) || !valid(rule.value) || rule.value === 0) continue;
      const count = questions.filter(question => groupOf(question) === group).length;
      if (count && rule.mode !== 'question') rules.separateTotals[group] = rule.value;
    }
  }
  return rules;
}

function readMultipleChoice(value: unknown): MultipleChoiceRule {
  if (isRecord(value) && (value.mode === 'proportional' || value.mode === 'fixed') && typeof value.percentage === 'number' && Number.isFinite(value.percentage) && value.percentage >= 0 && value.percentage <= 100) {
    return { mode: value.mode, percentage: value.percentage };
  }
  return { ...defaultMultipleChoiceRule };
}

function readTiming(value: unknown): TimingRules {
  if (isRecord(value) && ['practice', 'none', 'timed', 'exam'].includes(String(value.mode)) && typeof value.minutes === 'number' && Number.isFinite(value.minutes) && value.minutes >= 1 && value.minutes <= 1440) return { mode: value.mode === 'none' ? 'practice' : value.mode as TimingRules['mode'], minutes: value.minutes, showTimer: value.mode === 'none' ? false : value.showTimer !== false };
  return defaultTimingRules();
}

function readDocument(value: unknown): CachedDocument | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.source !== 'string' || typeof value.title !== 'string' || !Array.isArray(value.questions) || !value.questions.every(isQuestion) || !Array.isArray(value.failures) || !value.failures.every(isFailure)) return null;
  const ids = [...value.questions, ...value.failures].map(item => item.id);
  if (new Set(ids).size !== ids.length) return null;
  const questions = value.questions.map(question => {
    const q = { ...question, referenceAnswer: question.referenceAnswer ?? '' };
    if (!validAiResult(q.ai)) delete q.ai;
    if (q.sourceAnswer && (!isRecord(q.sourceAnswer) || !isQuestion({ ...q, ...q.sourceAnswer }))) delete q.sourceAnswer;
    return q;
  });
  const failures: RecognitionFailure[] = [];
  value.failures.forEach(failure => {
    const parsed = parseText(failure.source);
    if (parsed.questions.length === 1 && parsed.total === 1) questions.push({ ...parsed.questions[0], id: failure.id, number: failure.number });
    else failures.push(failure);
  });
  questions.sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
  const sourceTitle = extractDocumentTitle(value.source).title;
  const legacyDefault = value.titleOrigin === undefined && (['我的练习', '生活中的小知识'].includes(value.title) || !titleFromFileName(value.title));
  const title = value.titleOrigin === 'manual' ? value.title : value.title && !legacyDefault ? value.title : sourceTitle;
  const titleOrigin: TitleOrigin = ['empty', 'source', 'file', 'manual'].includes(String(value.titleOrigin)) ? value.titleOrigin as TitleOrigin : title ? sourceTitle === title ? 'source' : 'manual' : 'empty';
  return { id: value.id, title, titleOrigin, source: value.source, questions, failures, totalQuestions: ids.length, rules: readRules(value.rules, questions), multipleChoice: readMultipleChoice(value.multipleChoice), timing: readTiming(value.timing) };
}

export function restoreDocument(document: CachedDocument): Workspace {
  const { id, ...data } = structuredClone(document);
  return { ...newWorkspace(), ...data, cacheId: id, parsedSource: data.source };
}

export function loadWorkspace(): { workspace: Workspace; history: CachedDocument[]; warning: string } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (isRecord(raw) && raw.version === 2 && Array.isArray(raw.entries)) {
      const seen = new Set<string>();
      const history = raw.entries.map(readDocument).filter((entry): entry is CachedDocument => Boolean(entry)).filter(entry => {
        if (seen.has(entry.id) || seen.has(entry.source)) return false;
        seen.add(entry.id); seen.add(entry.source); return true;
      }).slice(0, 3);
      const active = history.find(entry => entry.id === raw.currentId) ?? history[0];
      return { workspace: active ? restoreDocument(active) : newWorkspace(), history, warning: '' };
    }
    const legacy: unknown = JSON.parse(localStorage.getItem(legacyStorageKey) || 'null');
    if (isRecord(legacy) && typeof legacy.source === 'string' && legacy.source.trim()) {
      const parsed = parseText(legacy.source);
      const title = typeof legacy.title === 'string' && !['我的练习', '生活中的小知识'].includes(legacy.title) && titleFromFileName(legacy.title) ? legacy.title : parsed.title;
      const document: CachedDocument = { id: crypto.randomUUID(), title, titleOrigin: title ? parsed.title === title ? 'source' : 'manual' : 'empty', source: legacy.source, questions: parsed.questions, failures: parsed.failures, totalQuestions: parsed.total, rules: readRules(legacy.rules, parsed.questions), multipleChoice: readMultipleChoice(legacy.multipleChoice), timing: defaultTimingRules() };
      return { workspace: restoreDocument(document), history: [document], warning: '' };
    }
    return { workspace: newWorkspace(), history: [], warning: '' };
  } catch { return { workspace: newWorkspace(), history: [], warning: '缓存读取失败' }; }
}

export function saveWorkspace(workspace: Workspace, history: CachedDocument[]): { history: CachedDocument[]; healthy: boolean } {
  if (!workspace.parsedSource.trim()) return { history, healthy: true };
  const existing = history.find(entry => entry.id === workspace.cacheId || entry.source === workspace.parsedSource);
  const document: CachedDocument = {
    id: existing?.id ?? crypto.randomUUID(), title: workspace.title, titleOrigin: workspace.titleOrigin, source: workspace.parsedSource,
    questions: structuredClone(workspace.questions), failures: structuredClone(workspace.failures),
    totalQuestions: workspace.totalQuestions, rules: structuredClone(workspace.rules), multipleChoice: { ...workspace.multipleChoice }, timing: { ...workspace.timing },
  };
  workspace.cacheId = document.id;
  const next = [document, ...history.filter(entry => entry.id !== document.id && entry.source !== document.source)].slice(0, 3);
  try {
    localStorage.setItem(storageKey, JSON.stringify({ version: 2, currentId: document.id, entries: next }));
    localStorage.removeItem(legacyStorageKey);
    return { history: next, healthy: true };
  } catch { return { history: next, healthy: false }; }
}
