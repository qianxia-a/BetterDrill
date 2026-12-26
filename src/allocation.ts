import { groupNames, groupOf, scoreGroups, type Question, type ScoreGroup, type ScoreRules } from './domain';

export interface ScorePlan {
  points: Record<string, number>;
  groups: Record<ScoreGroup, number>;
  total: number;
  issues: string[];
}

export function allocateScores(questions: Question[], rules: ScoreRules): ScorePlan {
  const plan: ScorePlan = { points: {}, groups: { choice: 0, judgment: 0, blank: 0, written: 0 }, total: 0, issues: [] };
  if (!questions.length) return plan;
  const distribute = (items: Question[], budget: number, name: string): void => {
    const fixed = items.filter(question => rules.questionPoints[question.id] !== undefined);
    const free = items.filter(question => rules.questionPoints[question.id] === undefined);
    const used = fixed.reduce((sum, question) => sum + rules.questionPoints[question.id], 0);
    fixed.forEach(question => { plan.points[question.id] = rules.questionPoints[question.id]; });
    const remaining = budget - used;
    if (remaining < -1e-8) plan.issues.push(`${name}的逐题赋分超出满分`);
    else if (!free.length && remaining > 1e-8) plan.issues.push(`${name}有 ${formatAmount(remaining)} 分待分配`);
    free.forEach(question => { plan.points[question.id] = Math.max(0, remaining) / free.length; });
  };
  if (rules.mode === 'count') questions.forEach(question => { plan.points[question.id] = 1; });
  else if (!rules.combined) {
    for (const group of scoreGroups) {
      const items = questions.filter(question => groupOf(question) === group);
      if (items.length) distribute(items, rules.separateTotals[group] ?? 100, groupNames[group]);
    }
  } else {
    const maximum = rules.total ?? 100;
    let reserved = 0;
    const pooled: Question[] = [];
    for (const group of scoreGroups) {
      const items = questions.filter(question => groupOf(question) === group);
      if (!items.length) continue;
      const budget = rules.groupTotals[group];
      if (budget === null) pooled.push(...items);
      else { reserved += budget; distribute(items, budget, groupNames[group]); }
    }
    if (reserved > maximum + 1e-8) plan.issues.push('题型总分超出试卷满分');
    else distribute(pooled, maximum - reserved, '总分');
  }
  questions.forEach(question => {
    const points = plan.points[question.id] ?? 0;
    plan.groups[groupOf(question)] += points;
    plan.total += points;
  });
  return plan;
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(value);
}
