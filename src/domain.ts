export type QuestionKind = 'single' | 'multiple' | 'judgment' | 'blank' | 'short-answer';
import type { AiResult } from './ai-types';
export type ScoreGroup = 'choice' | 'judgment' | 'blank' | 'written';
export type TitleOrigin = 'empty' | 'source' | 'file' | 'manual';

export interface Option { key: string; text: string }

export interface Question {
  id: string;
  number: string;
  kind: QuestionKind;
  stem: string;
  options: Option[];
  correctOptions: string[];
  correctJudgment: boolean | null;
  blanks: string[][];
  explanation: string;
  referenceAnswer: string;
  answerOrigin?: 'source' | 'missing' | 'ai';
  sourceAnswer?: ReferenceAnswer;
  ai?: AiResult;
}

export type ReferenceAnswer = Pick<Question, 'kind' | 'correctOptions' | 'correctJudgment' | 'blanks' | 'referenceAnswer'>;

export function hasReference(question: Question): boolean {
  if (question.kind === 'single' || question.kind === 'multiple') return question.correctOptions.length > 0;
  if (question.kind === 'judgment') return question.correctJudgment !== null;
  if (question.kind === 'blank') return question.blanks.length > 0 && question.blanks.every(answers => answers.some(answer => Boolean(answer.trim())));
  return Boolean(question.referenceAnswer.trim());
}

export interface ParseResult {
  questions: Question[];
  failures: RecognitionFailure[];
  total: number;
  title: string;
}

export interface RecognitionFailure {
  id: string;
  number: string;
  source: string;
}

export interface ScoreRules {
  version: 2;
  mode: 'points' | 'count';
  combined: boolean;
  total: number | null;
  groupTotals: Record<ScoreGroup, number | null>;
  separateTotals: Record<ScoreGroup, number | null>;
  questionPoints: Record<string, number>;
}
export const scoreGroups: ScoreGroup[] = ['choice', 'judgment', 'blank', 'written'];
export function defaultScoreRules(): ScoreRules {
  return { version: 2, mode: 'points', combined: false, total: null, groupTotals: { choice: null, judgment: null, blank: null, written: null }, separateTotals: { choice: null, judgment: null, blank: null, written: null }, questionPoints: {} };
}

export interface MultipleChoiceRule {
  mode: 'proportional' | 'fixed';
  percentage: number;
}

export const defaultMultipleChoiceRule: Readonly<MultipleChoiceRule> = { mode: 'proportional', percentage: 50 };
export type AnswerStatus = 'unanswered' | 'answered' | 'unfilled' | 'correct' | 'incorrect' | 'pending' | 'unavailable';
export const statusNames: Record<AnswerStatus, string> = {
  unanswered: '未答', answered: '已答', unfilled: '未填', correct: '正确', incorrect: '错误', pending: '待评分',
  unavailable: '答案获取失败',
};

export interface Attempt {
  selected: string[];
  blanks: string[];
  checked: boolean[];
  inspected: boolean;
  revealed: boolean;
  locked: boolean;
  gradedRatio: number | null;
  response: string;
  manualScore: string;
  aiPending: boolean;
  aiError: string;
  aiDetail: 'answer' | 'brief' | 'detailed';
  aiVisible: boolean;
  checkedRatio: number | null;
  comparisonRequired: boolean;
  comparison: boolean[] | null;
}

export interface PracticeSession {
  answerPriority: 'source' | 'ai' | 'ask';
  attempts: Record<string, Attempt>;
  submitted: boolean;
  submitting: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  deadline: number | null;
  autoSubmitted: boolean;
}

export interface TimingRules { mode: 'practice' | 'timed' | 'exam'; minutes: number; showTimer: boolean }
export interface DisplayPreferences { showPracticeTimer: boolean }
export function defaultTimingRules(): TimingRules { return { mode: 'practice', minutes: 60, showTimer: true }; }

export function practiceInProgress(workspace: Workspace): boolean {
  return Boolean(workspace.session && workspace.session.startedAt !== null && !workspace.session.submitted);
}

export function examRestricted(workspace: Workspace): boolean {
  return workspace.timing.mode === 'exam' && Boolean(workspace.session && workspace.session.finishedAt === null);
}

export interface Workspace {
  version: 2;
  cacheId: string | null;
  title: string;
  titleOrigin: TitleOrigin;
  source: string;
  parsedSource: string;
  questions: Question[];
  failures: RecognitionFailure[];
  totalQuestions: number;
  rules: ScoreRules;
  multipleChoice: MultipleChoiceRule;
  timing: TimingRules;
  session: PracticeSession | null;
  page: 'import' | 'practice' | 'settings';
}

export interface CachedDocument {
  id: string;
  title: string;
  titleOrigin: TitleOrigin;
  source: string;
  questions: Question[];
  failures: RecognitionFailure[];
  totalQuestions: number;
  rules: ScoreRules;
  multipleChoice: MultipleChoiceRule;
  timing: TimingRules;
}

export const kindNames: Record<QuestionKind, string> = {
  single: '单选题', multiple: '多选题', judgment: '判断题', blank: '填空题', 'short-answer': '简答题',
};

export const groupNames: Record<ScoreGroup | 'all', string> = { choice: '选择题', judgment: '判断题', blank: '填空题', written: '简答题', all: '总分' };

export function groupOf(question: Question): ScoreGroup {
  return question.kind === 'blank' ? 'blank' : question.kind === 'short-answer' ? 'written' : question.kind === 'judgment' ? 'judgment' : 'choice';
}

export function newWorkspace(): Workspace {
  return {
    version: 2, cacheId: null, title: '', titleOrigin: 'empty', source: '', parsedSource: '', questions: [], failures: [], totalQuestions: 0,
    rules: defaultScoreRules(),
    multipleChoice: { ...defaultMultipleChoiceRule }, timing: defaultTimingRules(),
    session: null, page: 'import',
  };
}

export function createSession(questions: Question[]): PracticeSession {
  return {
    answerPriority: 'source',
    submitted: false,
    submitting: false,
    startedAt: null, finishedAt: null, deadline: null, autoSubmitted: false,
    attempts: Object.fromEntries(questions.map(question => [question.id, {
      selected: [], blanks: question.blanks.map(() => ''), checked: question.blanks.map(() => false), inspected: false, revealed: false,
      locked: false, gradedRatio: null, response: '', manualScore: '',
      aiPending: false, aiError: '', aiDetail: 'brief', aiVisible: false,
      checkedRatio: null,
      comparisonRequired: false, comparison: null,
    }])),
  };
}
