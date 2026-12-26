import { groupNames, groupOf, scoreGroups, type Question, type ScoreGroup, type Workspace } from './domain';
import { allocateScores, type ScorePlan } from './allocation';
import { formatScore } from './scoring';
import { slidingSegments } from './motion';
import { escapeHtml as e } from './html';

export type ScoreEditors = Partial<Record<ScoreGroup, { query: string; id: string }>>;

function questionEditor(workspace: Workspace, group: ScoreGroup, items: Question[], plan: ScorePlan, editors: ScoreEditors): string {
  const state = editors[group];
  const query = (state?.query ?? '').trim().toLocaleLowerCase();
  const indexed = items.map(question => ({ question, index: workspace.questions.indexOf(question) + 1 }));
  const matches = indexed.filter(({ question, index }) => !query || String(index) === query || question.number === query || question.stem.toLocaleLowerCase().includes(query));
  const current = matches.find(item => item.question.id === state?.id) ?? (matches.length === 1 ? matches[0] : undefined);
  const assigned = indexed.filter(({ question }) => workspace.rules.questionPoints[question.id] !== undefined);
  return `<details class="question-scoring" id="question-scoring-${group}" data-retain><summary>单独赋分${assigned.length ? ` <span>${assigned.length}</span>` : ''}</summary><div class="question-score-editor"><input type="search" data-score-search="${group}" data-focus="score-search-${group}" aria-label="查找${groupNames[group]}" placeholder="题号或题干" value="${e(state?.query ?? '')}" /><select data-score-question="${group}" data-focus="score-question-${group}" aria-label="选择${groupNames[group]}"><option value="">${matches.length ? '选择题目' : '查无匹配题目'}</option>${matches.map(({ question, index }) => `<option value="${e(question.id)}" ${current?.question.id === question.id ? 'selected' : ''}>第 ${index} 题　${e(question.stem.slice(0, 75))}</option>`).join('')}</select>${current ? `<div class="selected-score-question"><p>第 ${current.index} 题　${e(current.question.stem)}</p><label>分值 <input type="number" data-question-score="${e(current.question.id)}" data-focus="points-${e(current.question.id)}" aria-label="第 ${current.index} 题分值" min="0" max="100000" step="any" placeholder="自动" value="${workspace.rules.questionPoints[current.question.id] ?? ''}" /><span>/ 当前 ${formatScore(plan.points[current.question.id] ?? 0)} 分</span></label></div>` : ''}${assigned.length ? `<div class="assigned-scores">${assigned.map(({ question, index }) => `<div><button class="assigned-question" data-action="select-score-question" data-group="${group}" data-id="${e(question.id)}" title="${e(question.stem)}">第 ${index} 题 <span>${formatScore(workspace.rules.questionPoints[question.id])} 分</span></button><button class="text-button" data-action="clear-question-score" data-id="${e(question.id)}" aria-label="清除第 ${index} 题赋分">清除</button></div>`).join('')}</div>` : ''}</div></details>`;
}

export function scoringView(workspace: Workspace, editors: ScoreEditors = {}): string {
  const { rules, questions } = workspace;
  const plan = allocateScores(questions, rules);
  const present = scoreGroups.filter(group => questions.some(question => groupOf(question) === group));
  const modeTabs = slidingSegments('score-mode-tabs', '计分方式', rules.mode, [['points', '满分制'], ['count', '题数制']].map(([value, label]) => ({ value, label, attributes: { 'data-action': 'scoring-mode', 'data-mode': value } })), 'score-mode-segments');
  const motionKey = `${rules.mode}:${rules.combined}:${workspace.multipleChoice.mode}`;
  const budgets = rules.combined ? rules.groupTotals : rules.separateTotals;
  return `<div class="score-frame" data-import-region="scoring"><section class="card scoring-card" data-motion-panel="score-module" data-motion-type="module" data-motion-key="${motionKey}"><div class="card-head"><h2>计分</h2><div class="scoring-toolbar"><select id="scoring-scope" aria-label="计分范围"><option value="separate" ${rules.combined ? '' : 'selected'}>按题型</option><option value="combined" ${rules.combined ? 'selected' : ''}>合并总分</option></select>${modeTabs}</div></div>
  <div class="scoring-details" data-motion-panel="score-details" data-motion-key="${motionKey}"><div data-motion-layer>
  ${rules.combined ? `<div class="score-total">${rules.mode === 'points' ? `<label class="total-setting">试卷满分 <input type="number" id="total-score" data-focus="score-total" aria-label="试卷满分" min="0.01" max="100000" step="any" value="${rules.total ?? ''}" placeholder="100" /> 分</label>` : `<strong>满分 ${formatScore(plan.total)} 分</strong>`}</div>` : ''}
  <div class="score-settings">${present.map(group => { const items = questions.filter(question => groupOf(question) === group); return `<div class="score-setting" data-score-card="${group}"><div class="score-setting-title"><h3>${groupNames[group]}</h3><span>${items.length} 题</span></div>${rules.mode === 'points' ? `<label class="group-budget">满分 <input type="number" data-score-group="${group}" data-focus="score-${group}" aria-label="${groupNames[group]}满分" min="0" max="100000" step="any" value="${budgets[group] ?? ''}" placeholder="${rules.combined ? '自动分配' : '100'}" /> 分</label>` : ''}<p class="score-caption">${formatScore(plan.groups[group])} 分${rules.mode === 'count' ? '，每题 1 分' : ''}</p>${rules.mode === 'points' ? questionEditor(workspace, group, items, plan, editors) : ''}</div>`; }).join('')}</div>
  ${plan.issues.length ? `<div class="score-errors" role="status">${plan.issues.map(issue => `<p>${e(issue)}</p>`).join('')}</div>` : ''}
  ${questions.some(question => question.kind === 'multiple') ? `<div class="multiple-setting"><label for="multiple-mode">多选少选</label><select id="multiple-mode" aria-label="多选少选计分"><option value="proportional" ${workspace.multipleChoice.mode === 'proportional' ? 'selected' : ''}>按选对比例</option><option value="fixed" ${workspace.multipleChoice.mode === 'fixed' ? 'selected' : ''}>固定得分比例</option></select>${workspace.multipleChoice.mode === 'fixed' ? `<label class="percentage-field"><input type="number" id="multiple-percentage" aria-label="少选得分比例" min="0" max="100" step="0.01" value="${workspace.multipleChoice.percentage}" /> %</label>` : ''}<span>错选 0 分，全选满分</span></div>` : ''}</div></div></section></div>`;
}
