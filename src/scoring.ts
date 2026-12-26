import { defaultMultipleChoiceRule, groupOf, hasReference, type AnswerStatus, type Attempt, type MultipleChoiceRule, type PracticeSession, type Question, type ScoreGroup, type ScoreRules } from './domain';
import { allocateScores } from './allocation';

export function normalizeAnswer(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase();
}

export function normalizeWrittenAnswer(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\uFEFF\u200B-\u200D\u2060]/g, '')
    .replace(/[\p{P}\p{S}]/gu, (character: string, offset: number, text: string) => {
      if (/[+\-−=<>≤≥≠×÷/%]/.test(character)) return character === '−' ? '-' : character;
      return character === '.' && /\d/.test(text[offset - 1] ?? '') && /\d/.test(text[offset + 1] ?? '') ? '.' : '';
    });
}

export function writtenAnswerMatches(reference: string, response: string): boolean {
  const expected = normalizeWrittenAnswer(reference);
  const actual = normalizeWrittenAnswer(response);
  return expected.length > 0 && actual.length > 0 && expected === actual;
}

export function blankIsCorrect(question: Question, attempt: Attempt, index: number): boolean {
  const input = normalizeAnswer(attempt.blanks[index] ?? '');
  if (attempt.comparisonRequired && attempt.comparison) return input.length > 0 && attempt.comparison[index] === true;
  return input.length > 0 && (question.blanks[index] ?? []).some(answer => normalizeAnswer(answer) === input);
}

export function isAnswered(question: Question, attempt: Attempt | undefined): boolean {
  if (!attempt) return false;
  if (attempt.locked) return true;
  if (question.kind === 'short-answer') return Boolean(attempt.response.trim());
  if (question.kind === 'blank') return question.blanks.length > 0 && question.blanks.every((_, index) => Boolean(attempt.blanks[index]?.trim()));
  return attempt.selected.length > 0;
}

export function hasResponse(question: Question, attempt: Attempt): boolean {
  if (question.kind === 'short-answer') return Boolean(attempt.response.trim());
  if (question.kind === 'blank') return attempt.blanks.some(value => Boolean(value.trim()));
  return attempt.selected.length > 0;
}

export function answerStatus(question: Question, attempt: Attempt, rule: MultipleChoiceRule = defaultMultipleChoiceRule): AnswerStatus {
  if (!attempt.locked && !attempt.inspected) return isAnswered(question, attempt) ? 'answered' : 'unanswered';
  if (!hasResponse(question, attempt)) return 'unfilled';
  if (attempt.aiError && (!hasReference(question) || attempt.comparisonRequired)) return 'unavailable';
  if (attempt.comparisonRequired && !attempt.comparison) return 'pending';
  if (attempt.locked && attempt.gradedRatio === null) return 'pending';
  if (question.kind === 'multiple' && new Set(attempt.selected).size !== new Set(question.correctOptions).size) return 'incorrect';
  return (!attempt.locked && attempt.checkedRatio !== null ? attempt.checkedRatio : questionRatio(question, attempt, rule)) === 1 ? 'correct' : 'incorrect';
}

export function questionRatio(question: Question, attempt: Attempt | undefined, rule: MultipleChoiceRule = defaultMultipleChoiceRule): number {
  if (!attempt) return 0;
  if (attempt.locked) return attempt.gradedRatio ?? 0;
  if (!hasReference(question)) return 0;
  if (attempt.comparisonRequired && attempt.comparison && question.kind === 'short-answer') return attempt.comparison[0] ? 1 : 0;
  if (question.kind === 'short-answer') return writtenAnswerMatches(question.referenceAnswer, attempt.response) ? 1 : 0;
  if (question.kind === 'blank') {
    return question.blanks.length ? question.blanks.filter((_, index) => blankIsCorrect(question, attempt, index)).length / question.blanks.length : 0;
  }
  if (question.kind === 'judgment') return attempt.selected[0] === String(question.correctJudgment) ? 1 : 0;
  const selected = new Set(attempt.selected);
  const expected = new Set(question.correctOptions);
  if (!selected.size || !expected.size || [...selected].some(key => !expected.has(key))) return 0;
  if (selected.size === expected.size) return 1;
  return question.kind === 'multiple' ? rule.mode === 'proportional' ? selected.size / expected.size : rule.percentage / 100 : 0;
}

export function lockAttempt(question: Question, attempt: Attempt, rule: MultipleChoiceRule = defaultMultipleChoiceRule): void {
  if (attempt.locked) return;
  const ratio = questionRatio(question, attempt, rule);
  attempt.locked = true;
  attempt.gradedRatio = hasResponse(question, attempt) && (!hasReference(question) || attempt.comparisonRequired && !attempt.comparison || question.kind === 'short-answer' && ratio !== 1 && !attempt.comparison) ? null : ratio;
  attempt.checked = question.blanks.map(() => true);
}

export function canSubmit(questions: Question[], session: PracticeSession): boolean {
  return questions.length > 0 && questions.every(question => {
    const attempt = session.attempts[question.id];
    return Boolean(attempt) && (!hasResponse(question, attempt) || hasReference(question) && (!attempt.comparisonRequired || attempt.comparison !== null) && (question.kind !== 'short-answer' || attempt.gradedRatio !== null || writtenAnswerMatches(question.referenceAnswer, attempt.response)));
  });
}

export function manualMaximum(points: number): number {
  return Number(points.toFixed(2)) || points;
}

export function manualScoreRatio(points: number, earned: number): number | null {
  const maximum = manualMaximum(points);
  if (!Number.isFinite(earned) || earned < 0 || earned > maximum) return null;
  return earned === maximum ? 1 : Math.min(1, earned / points);
}

export function formatManualMaximum(points: number): string {
  return new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: points < 0.005 ? 6 : 12 }).format(manualMaximum(points));
}

export function groupMaximum(questions: Question[], rules: ScoreRules, group: ScoreGroup): number {
  return allocateScores(questions, rules).groups[group];
}

export function questionPoints(questions: Question[], rules: ScoreRules, question: Question): number {
  return allocateScores(questions, rules).points[question.id] ?? 0;
}

export function groupResult(questions: Question[], rules: ScoreRules, session: PracticeSession, group: ScoreGroup | 'all', multipleChoice: MultipleChoiceRule = defaultMultipleChoiceRule) {
  const items = questions.filter(question => group === 'all' || groupOf(question) === group);
  const plan = allocateScores(questions, rules);
  const maximum = group === 'all' ? plan.total : plan.groups[group];
  const ratios = items.map(question => questionRatio(question, session.attempts[question.id], multipleChoice));
  return {
    count: items.length,
    maximum,
    earned: items.reduce((sum, question, index) => sum + (plan.points[question.id] ?? 0) * ratios[index], 0),
    correct: items.filter(question => answerStatus(question, session.attempts[question.id], multipleChoice) === 'correct').length,
    partial: ratios.filter(value => value > 0 && value < 1).length,
    pending: items.filter(question => session.attempts[question.id].locked && session.attempts[question.id].gradedRatio === null).length,
    unfilled: items.filter(question => !hasResponse(question, session.attempts[question.id])).length,
  };
}

export function formatScore(value: number): string {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value);
}
