import type { PracticeSession, TimingRules } from './domain';

export function beginPractice(session: PracticeSession, rules: TimingRules, now = Date.now()): void {
  if (session.startedAt !== null || session.submitted) return;
  session.startedAt = now;
  session.deadline = rules.mode === 'practice' ? null : now + rules.minutes * 60000;
}

export function timerSeconds(session: PracticeSession, rules: TimingRules, now = Date.now()): number {
  if (rules.mode === 'practice') return session.startedAt === null ? 0 : Math.max(0, Math.floor(((session.finishedAt ?? now) - session.startedAt) / 1000));
  return session.deadline === null ? Math.ceil(rules.minutes * 60) : Math.max(0, Math.ceil((session.deadline - (session.finishedAt ?? now)) / 1000));
}

export function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60), remainder = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}
