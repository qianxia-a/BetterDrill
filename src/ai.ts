import { hasReference, type Question, type ReferenceAnswer } from './domain';
import type { AiResult, AiSettings, ConnectionFailure } from './ai-types';

export function referenceOf(question: Question): ReferenceAnswer {
  return structuredClone({ kind: question.kind, correctOptions: question.correctOptions, correctJudgment: question.correctJudgment, blanks: question.blanks, referenceAnswer: question.referenceAnswer });
}

export function aiConfigured(settings: AiSettings): boolean {
  return Boolean(settings.baseUrl.trim() && settings.model.trim() && settings.hasKey);
}

export function comparisonReference(question: Question): Question {
  const original = question.sourceAnswer ? { ...question, ...question.sourceAnswer } : question;
  return hasReference(original) ? original : question;
}

export function applyAiAnswer(question: Question): void {
  if (!question.ai) return;
  question.sourceAnswer ??= referenceOf(question);
  Object.assign(question, structuredClone(question.ai.answer));
  if (question.kind === 'single' && question.correctOptions.length > 1) question.kind = 'multiple';
  question.answerOrigin = 'ai';
}

export function restoreAnswerPreference(question: Question, priority: AiSettings['answerPriority']): void {
  if (question.sourceAnswer) Object.assign(question, structuredClone(question.sourceAnswer));
  question.answerOrigin = hasReference(question) ? 'source' : 'missing';
  if (question.ai && (!hasReference(question) || priority === 'ai')) applyAiAnswer(question);
}

export function answerConflict(question: Question, result: AiResult): boolean {
  const original = question.sourceAnswer ?? referenceOf(question);
  const q = { ...question, ...original };
  if (!hasReference(q)) return false;
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  if (q.kind === 'single' || q.kind === 'multiple') return [...q.correctOptions].sort().join() !== [...result.answer.correctOptions].sort().join();
  if (q.kind === 'judgment') return q.correctJudgment !== result.answer.correctJudgment;
  if (q.kind === 'blank') return q.blanks.some((answers, index) => !result.answer.blanks[index]?.some(answer => answers.some(expected => normalize(answer) === normalize(expected))));
  return normalize(q.referenceAnswer) !== normalize(result.answer.referenceAnswer);
}

export function aiErrorMessage(error: string): string {
  return error === 'configuration' || error === 'network' ? '请检查网络或 API 设置' : error === 'cancelled' ? '请求已取消' : '未能思考到正确答案';
}

export function connectionErrorMessage(error: string, reason?: ConnectionFailure): string {
  if (error === 'configuration') return '请填写 API 地址、密钥和模型';
  if (error === 'cancelled') return '请求已取消';
  if (reason === 'authentication') return '请检查密钥和接口权限';
  if (reason === 'address') return '请检查 API 地址和模型名称';
  if (reason === 'rate-limit') return '请检查调用额度或稍后尝试';
  if (reason === 'service') return '服务暂时异常，请稍后尝试';
  if (reason === 'timeout') return '请求超时，请检查网络或服务状态';
  if (error === 'answer') return '接口回复未通过格式或内容校验';
  return '请检查网络或 API 设置';
}

export function validAiResult(value: unknown): value is AiResult {
  if (!value || typeof value !== 'object') return false;
  const v = value as AiResult;
  return v.ok === true && typeof v.explanation === 'string' && v.explanation.length <= 20000 &&
    typeof v.model === 'string' && typeof v.reviewModel === 'string' && typeof v.attemptKey === 'string' &&
    ['answer', 'brief', 'detailed'].includes(v.detail) && (v.comparison === undefined || Array.isArray(v.comparison) && v.comparison.every(item => typeof item === 'boolean')) && (v.gradeRatio === null || Number.isFinite(v.gradeRatio) && v.gradeRatio >= 0 && v.gradeRatio <= 1) &&
    Boolean(v.answer) && Array.isArray(v.answer.correctOptions) && v.answer.correctOptions.every(key => typeof key === 'string') &&
    (v.answer.correctJudgment === null || typeof v.answer.correctJudgment === 'boolean') &&
    Array.isArray(v.answer.blanks) && v.answer.blanks.every(answers => Array.isArray(answers) && answers.every(answer => typeof answer === 'string')) && typeof v.answer.referenceAnswer === 'string';
}
