import { examRestricted, practiceInProgress, groupNames, groupOf, hasReference, kindNames, scoreGroups, statusNames, type Attempt, type CachedDocument, type DisplayPreferences, type Question, type ScoreGroup, type Workspace } from './domain';
import { answerText, blankParts } from './parser';
import { answerStatus, blankIsCorrect, formatManualMaximum, formatScore, groupResult, isAnswered, manualMaximum, questionRatio } from './scoring';
import { icon } from './icons';
import { escapeHtml as e } from './html';
import { allocateScores } from './allocation';
import { scoringView, type ScoreEditors } from './score-view';
import { settingsView } from './settings-view';
import { defaultAiSettings, type AiSettings } from './ai-types';
import { formatTime, timerSeconds } from './timing';
import { slidingSegments } from './motion';
import { productName, productVersion } from './product';
import { aiConfigured, aiErrorMessage, answerConflict } from './ai';

export type Modal = { type: 'help'; section?: string } | { type: 'failures' } | { type: 'edit'; id: string; text: string; error: string } | { type: 'answer-choice'; useAi: () => void; useSource: () => void } | { type: 'confirm'; title: string; message: string; confirmLabel: string; run: () => void } | null;

export function shell(workspace: Workspace, history: CachedDocument[], settings: AiSettings = defaultAiSettings, editors: ScoreEditors = {}, preferences: DisplayPreferences = { showPracticeTimer: true }): string {
  const waiting = workspace.page === 'practice' && workspace.timing.mode === 'exam' && workspace.session?.startedAt === null;
  return `<aside class="sidebar" ${waiting ? 'inert' : ''}>
  <nav aria-label="主要功能"><button class="nav-item ${workspace.page === 'import' ? 'active' : ''}" data-action="page-import" ${practiceInProgress(workspace) ? 'disabled title="答题中"' : ''} ${workspace.page === 'import' ? 'aria-current="page"' : ''}>${icon('upload')}<span>导入题目</span></button><button class="nav-item ${workspace.page === 'practice' ? 'active' : ''}" data-action="page-practice" ${workspace.page === 'practice' ? 'aria-current="page"' : ''}>${icon('pen')}<span>开始作答</span></button></nav>
  <div class="sidebar-bottom"><button class="help-button ${workspace.page === 'settings' ? 'active' : ''}" data-action="page-settings">${icon('settings')} 设置</button><button class="help-button" data-action="help">${icon('help')} 如何使用？</button></div></aside>
  <div class="workspace"><main id="main-content" ${waiting ? 'inert' : ''}>${workspace.page === 'import' ? importView(workspace, history, editors) : workspace.page === 'settings' ? settingsView(settings, preferences) : practiceView(workspace, settings)}</main></div>${waiting ? `<div class="exam-overlay" role="dialog" aria-modal="true" aria-labelledby="exam-title"><section class="exam-start-card"><h2 id="exam-title">${e(workspace.title || '考试')}</h2><p>${workspace.questions.length} 题　${workspace.timing.minutes} 分钟</p><button class="button primary large" data-action="begin-exam">开始考试</button><button class="text-button" data-action="page-import">返回导入</button></section></div>` : ''}`;
}

function recognitionStatus(workspace: Workspace): string {
  return workspace.totalQuestions ? `<button class="recognition-status ${workspace.failures.length ? 'has-failures' : ''}" data-action="failures" ${workspace.failures.length ? '' : 'disabled'}>${icon(workspace.failures.length ? 'help' : 'check')}<span>共 ${workspace.totalQuestions} 题，${workspace.failures.length} 题识别失败</span>${workspace.failures.length ? icon('chevron') : ''}</button>` : '';
}

function importView(workspace: Workspace, history: CachedDocument[], editors: ScoreEditors): string {
  const modes = slidingSegments('timing-mode', '练习模式', workspace.timing.mode, [['practice', '练习模式'], ['timed', '计时模式'], ['exam', '考试模式']].map(([value, label]) => ({ value, label, attributes: { 'data-action': 'timing-mode', 'data-mode': value } })), 'mode-segments');
  const countdown = workspace.timing.mode !== 'practice';
  const ready = workspace.questions.length > 0 && workspace.source === workspace.parsedSource && allocateScores(workspace.questions, workspace.rules).issues.length === 0;
  return `<section class="page-heading" data-import-region="heading"><label class="document-title-field"><span class="sr-only">题目名称</span><input id="practice-title" data-focus="title" class="document-title" maxlength="80" aria-label="题目名称" value="${e(workspace.title)}" placeholder="题目名称" /></label>${history.length ? `<label class="recent-field"><span class="sr-only">最近题目</span><select id="recent-documents" aria-label="最近题目"><option value="">最近题目</option>${history.map(entry => `<option value="${e(entry.id)}">${e(entry.title || entry.questions[0]?.stem.slice(0, 20) || '题目名称')}（${entry.totalQuestions}题）</option>`).join('')}</select></label>` : ''}</section>
  <section class="import-toolbar" data-import-region="timing"><div class="mode-controls">${modes}<div class="mode-duration ${countdown ? 'is-open' : ''}" data-motion-panel="countdown-duration" data-motion-type="reveal" data-motion-key="${countdown ? 'shown' : 'hidden'}" ${countdown ? '' : 'inert'}><label class="duration-setting" data-motion-layer>时长 <input type="number" id="timing-minutes" min="1" max="1440" step="1" value="${workspace.timing.minutes}" aria-label="作答时长" ${countdown ? '' : 'disabled'} /> 分钟</label></div></div><button class="button primary" data-action="start" ${ready ? '' : 'disabled'}>${workspace.session && !workspace.session.submitted ? '继续作答' : '开始作答'} ${icon('arrow')}</button></section>
  <section class="card source-card" data-import-region="source"><div class="card-head"><h2>题目文本</h2><button class="button secondary" data-action="file">${icon('folder')} 打开文件</button></div><label class="sr-only" for="source-text">题目文本</label><textarea id="source-text" data-focus="source" class="source-input" spellcheck="false" placeholder="粘贴题目与答案">\n${e(workspace.source)}</textarea><div class="source-bottom"><div class="recognition-row" data-import-region="recognition">${recognitionStatus(workspace)}</div><span id="source-count">${workspace.source.length.toLocaleString('zh-CN')} 字</span></div></section>
  ${scoringView(workspace, editors)}`;

}

function practiceView(workspace: Workspace, settings: AiSettings): string {
  const session = workspace.session;
  if (!session || !workspace.questions.length) return `<section class="practice-empty card"><span class="empty-icon">${icon('pen')}</span><h1>题目</h1><button class="button primary" data-action="page-import">导入题目 ${icon('arrow')}</button></section>`;
  const answered = workspace.questions.filter(question => isAnswered(question, session.attempts[question.id])).length;
  const groups: (ScoreGroup | 'all')[] = workspace.rules.combined ? ['all'] : scoreGroups.filter(group => workspace.questions.some(question => groupOf(question) === group));
  const plan = allocateScores(workspace.questions, workspace.rules);
  const exam = examRestricted(workspace);
  return `<section class="page-heading practice-heading">${exam ? '' : `<button class="button secondary" data-action="restart">${icon('reset')} 重新练习</button>`}<h1 class="${workspace.title.trim() ? '' : 'title-placeholder'}">${e(workspace.title.trim() || '题目名称')}</h1><div class="practice-tools">${exam ? '' : `<label class="practice-detail">AI 解析 <select id="practice-ai-detail" aria-label="全局 AI 解析档位"><option value="answer" ${settings.detail === 'answer' ? 'selected' : ''}>仅答案</option><option value="brief" ${settings.detail === 'brief' ? 'selected' : ''}>简析</option><option value="detailed" ${settings.detail === 'detailed' ? 'selected' : ''}>详解</option></select></label>`}${workspace.timing.mode !== 'practice' || workspace.timing.showTimer ? `<div class="practice-timer" aria-label="${workspace.timing.mode === 'practice' ? '用时' : '剩余时间'}"><span>${workspace.timing.mode === 'practice' ? '用时' : '剩余时间'}</span><strong id="practice-timer">${formatTime(timerSeconds(session, workspace.timing))}</strong></div>` : ''}</div></section>
  <div class="practice-layout"><div class="question-list">${session.submitted ? `<div class="result-grid">${groups.map(group => resultCard(workspace, group)).join('')}</div>` : ''}${workspace.questions.map((question, index) => questionCard(workspace, question, index, plan.points[question.id] ?? 0, aiConfigured(settings))).join('')}</div><aside class="practice-aside"><section class="card answer-sheet"><div class="card-head"><h2>答题概览</h2><span id="progress-count">${answered} / ${workspace.questions.length}</span></div><div class="progress-track"><span id="progress-bar" style="width:${answered / workspace.questions.length * 100}%"></span></div><div class="question-map-scroll" tabindex="0" role="region" aria-label="题号列表"><div class="question-map">${workspace.questions.map((question, index) => { const status = answerStatus(question, session.attempts[question.id], workspace.multipleChoice); return `<button data-action="jump" data-id="${e(question.id)}" class="map-button ${status}" aria-label="前往第 ${index + 1} 题，${statusNames[status]}">${index + 1}</button>`; }).join('')}</div></div><div class="map-legend"><span><i></i>未答</span><span><i class="legend-complete"></i>已答</span><span><i class="legend-correct"></i>正确</span><span><i class="legend-incorrect"></i>错误</span><span><i class="legend-unfilled"></i>未填</span>${workspace.questions.some(question => question.kind === 'short-answer') ? '<span><i class="legend-pending"></i>待评分</span>' : ''}</div><div class="sheet-scores">${groups.map(group => `<div><span>${groupNames[group]}</span><strong>${formatScore(group === 'all' ? plan.total : plan.groups[group])}<small> 分</small></strong></div>`).join('')}</div><button id="submit-practice" class="button primary full" data-action="submit" ${session.submitted ? 'disabled' : ''}>${session.submitted ? '已提交' : '提交'}</button></section></aside></div>`;
}

function resultCard(workspace: Workspace, group: ScoreGroup | 'all'): string {
  const result = groupResult(workspace.questions, workspace.rules, workspace.session!, group, workspace.multipleChoice);
  const percent = result.maximum ? Math.round(result.earned / result.maximum * 100) : 0;
  return `<section class="card result-card"><div><span class="result-label">${groupNames[group]}</span><div class="result-number">${formatScore(result.earned)}<span>/ ${formatScore(result.maximum)} 分</span></div><p>正确 ${result.correct} / ${result.count}${result.pending ? `，待评分 ${result.pending}` : ''}${result.unfilled ? `，未填 ${result.unfilled}` : ''}</p></div><div class="result-ring" style="--percent:${percent}%"><span>${percent}<small>%</small></span></div></section>`;
}

function questionCard(workspace: Workspace, question: Question, index: number, points: number, aiReady: boolean): string {
  const session = workspace.session!;
  const attempt = session.attempts[question.id];
  const ratio = questionRatio(question, attempt, workspace.multipleChoice);
  const locked = session.submitted || attempt.locked || attempt.aiPending;
  const exam = examRestricted(workspace);
  const assessed = attempt.gradedRatio !== null;
  const status = answerStatus(question, attempt, workspace.multipleChoice);
  return `<article class="card question-card kind-${question.kind} ${exam ? 'exam-question' : ''}" id="question-${e(question.id)}"><div class="question-card-head"><div><span class="question-index">${String(index + 1).padStart(2, '0')}</span><span class="question-kind">${kindNames[question.kind]}</span></div><span class="question-points">${assessed ? `<b class="${ratio === 1 ? 'text-green' : ratio > 0 ? 'text-amber' : 'text-red'}">${formatScore(points * ratio)}</b> / ` : ''}${formatScore(points)} 分</span></div>
  ${question.kind === 'blank' ? blankQuestion(workspace, question) : question.kind === 'short-answer' ? `<h3 class="question-stem">${e(question.stem)}</h3><textarea class="response-input" data-response="${e(question.id)}" data-focus="response-${e(question.id)}" aria-label="第 ${index + 1} 题作答" ${locked ? 'disabled' : ''}>${e(attempt.response)}</textarea>` : `<h3 class="question-stem">${e(question.stem)}</h3><div class="options">${(question.kind === 'judgment' ? [{ key: 'true', text: '正确' }, { key: 'false', text: '错误' }] : question.options).map(option => { const selected = attempt.selected.includes(option.key); return `<button class="option ${selected ? 'selected' : ''}" data-action="choose" data-id="${e(question.id)}" data-key="${e(option.key)}" ${locked ? 'disabled' : ''} aria-pressed="${selected}"><span class="option-key ${question.kind === 'multiple' ? 'square' : ''}">${question.kind === 'judgment' ? icon(option.key === 'true' ? 'check' : 'close') : e(option.key)}</span><span>${e(option.text)}</span><span class="option-state">${selected ? icon('check') : ''}</span></button>`; }).join('')}</div>`}
  ${exam ? '' : `<div class="answer-toggle-row"><div class="question-actions"><button class="button secondary question-check" data-action="check-question" data-id="${e(question.id)}" ${locked || exam ? 'disabled' : ''}>${hasReference(question) ? '检查' : 'AI 检查'}</button><button class="text-button answer-toggle" data-action="reveal" data-id="${e(question.id)}" aria-expanded="${attempt.revealed}" aria-controls="answer-${e(question.id)}" ${attempt.aiPending || exam ? 'disabled' : ''}>${icon('eye')} ${attempt.revealed ? '收起答案' : question.kind === 'short-answer' ? '答案与评分' : '答案与解析'} ${icon('down', attempt.revealed ? 'rotate' : '')}</button>${aiControls(question, attempt, aiReady && !exam)}</div>${['unfilled', 'correct', 'incorrect', 'pending', 'unavailable'].includes(status) ? `<span class="answer-result status-${status}" role="status">${statusNames[status]}</span>` : ''}</div>`}
  ${!exam && attempt.revealed ? `<div class="answer-panel" id="answer-${e(question.id)}"><span class="answer-label">${question.answerOrigin === 'ai' ? 'AI 参考答案' : question.kind === 'short-answer' ? '参考答案' : '答案'}</span><p>${e(answerText(question))}</p>${question.explanation && question.answerOrigin !== 'ai' ? `<span class="answer-label">解析</span><p class="explanation">${e(question.explanation)}</p>` : ''}${question.kind === 'short-answer' && hasReference(question) ? manualGrading(question, attempt, points, index) : ''}</div>` : ''}
  ${attempt.aiError ? `<div class="ai-error" role="status">${status === 'unavailable' ? '' : '<strong>答案获取失败</strong>'}<span>${e(aiErrorMessage(attempt.aiError))}</span></div>` : ''}${exam ? '' : aiPanel(question, attempt, points)}</article>`;
}

function aiControls(question: Question, attempt: Attempt, aiReady: boolean): string {
  const desktop = typeof window !== 'undefined' && Boolean(window.studyAi);
  return `<button class="text-button ai-explain" data-action="ai-explain" data-id="${e(question.id)}" ${desktop && aiReady && !attempt.aiPending ? '' : 'disabled'} ${aiReady ? '' : 'title="AI 解析暂不可用"'}>AI 解析</button>${attempt.aiPending ? `<span class="ai-pending" role="status">获取答案中</span><button class="text-button" data-action="cancel-ai" data-id="${e(question.id)}">取消</button>` : ''}`;
}

function aiPanel(question: Question, attempt: Attempt, points: number): string {
  const result = question.ai;
  if (!attempt.aiVisible || !result) return '';
  const answer = { ...question, ...result.answer };
  return `<div class="answer-panel ai-panel"><span class="answer-label">AI 参考答案</span><p>${e(answerText(answer))}</p>${attempt.aiDetail !== 'answer' && result.explanation ? `<p>${e(result.explanation)}</p>` : ''}${answerConflict(question, result) ? '<p class="ai-conflict">原文与 AI 答案存在差异，请按设置中的答案策略核对。</p>' : ''}${result.gradeRatio !== null && question.kind === 'short-answer' ? `<p>建议得分 ${formatScore(points * result.gradeRatio)} 分</p>` : ''}<small>${result.cached ? '缓存结果，' : ''}${e(result.model)}${result.inputTokens !== null && result.outputTokens !== null ? `，输入 ${result.inputTokens}，输出 ${result.outputTokens} tokens` : '，用量未知'}</small></div>`;
}

function manualGrading(question: Question, attempt: Attempt, points: number, index: number): string {
  const graded = attempt.gradedRatio !== null;
  const automaticFull = graded && attempt.manualScore === '' && attempt.gradedRatio === 1;
  const scoreValue = graded ? attempt.manualScore || String(automaticFull ? manualMaximum(points) : 0) : attempt.manualScore;
  const aiRatio = question.ai?.gradeRatio ?? attempt.checkedRatio;
  const suggested = !graded && aiRatio !== null && question.ai?.attemptKey === JSON.stringify({ selected: attempt.selected, blanks: attempt.blanks, response: attempt.response });
  return `<div class="manual-grading"><label>得分 <input type="number" min="0" max="${manualMaximum(points)}" step="any" data-manual="${e(question.id)}" data-focus="manual-${e(question.id)}" aria-label="第 ${index + 1} 题得分" value="${e(scoreValue)}" ${graded ? 'disabled' : ''} /><span>/ ${formatManualMaximum(points)} 分</span></label>${suggested ? `<small>AI 建议 ${formatScore(points * aiRatio!)} 分</small>` : ''}<button class="button primary" data-action="grade-written" data-id="${e(question.id)}" ${graded ? 'disabled' : ''}>${automaticFull ? '自动满分' : graded ? '已评分' : '确认评分'}</button></div>`;
}

function blankQuestion(workspace: Workspace, question: Question): string {
  const session = workspace.session!;
  const attempt = session.attempts[question.id];
  const parts = blankParts(question.stem);
  const locked = session.submitted || attempt.locked || attempt.aiPending;
  const exam = examRestricted(workspace);
  return `<div class="question-stem blank-stem">${parts.map((part, index) => {
    const status = !attempt.blanks[index]?.trim() ? 'unfilled' : (!hasReference(question) || attempt.comparisonRequired && !attempt.comparison) ? attempt.aiError ? 'unavailable' : 'pending' : blankIsCorrect(question, attempt, index) ? 'correct' : 'incorrect';
    const checked = attempt.checked[index] || attempt.locked || session.submitted;
    return `${e(part)}${index < parts.length - 1 ? `<span class="blank-block"><span class="blank-control ${exam ? 'exam-blank' : ''} ${checked ? `blank-${status}` : ''}"><input type="text" class="blank-input" data-blank="${e(question.id)}" data-index="${index}" data-focus="blank-${e(question.id)}-${index}" aria-label="第 ${workspace.questions.indexOf(question) + 1} 题第 ${index + 1} 空" value="${e(attempt.blanks[index] ?? '')}" placeholder="第 ${index + 1} 空" autocomplete="off" ${locked ? 'disabled' : ''}/>${exam ? '' : `<button class="blank-check" data-action="check-blank" data-id="${e(question.id)}" data-index="${index}" aria-label="检查第 ${index + 1} 空" ${locked || exam ? 'disabled' : ''}>${icon('check')}<span>检查</span></button>`}</span>${checked ? `<small class="blank-feedback status-${status}" role="status">${statusNames[status]}</small>` : ''}</span>` : ''}`;
  }).join('')}</div>`;
}

export function modalView(modal: Modal, workspace: Workspace): string {
  if (!modal) return '';
  let content: string;
  const close = `<button class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close')}</button>`;
  if (modal.type === 'help') content = `<div class="modal-heading"><h2 id="modal-title">如何使用？</h2>${close}</div>${helpContent(modal.section ?? 'import')}`;

  else if (modal.type === 'failures') content = `<div class="modal-heading"><h2 id="modal-title">共 ${workspace.totalQuestions} 题，${workspace.failures.length} 题识别失败</h2>${close}</div><div class="failure-list">${workspace.failures.map(item => `<article class="failure-item"><div><span>第 ${e(item.number)} 题</span><span class="failure-badge">识别失败</span><button class="icon-button" data-action="edit" data-id="${e(item.id)}" aria-label="编辑第 ${e(item.number)} 题">${icon('edit')}</button></div><p>${e(item.source)}</p></article>`).join('')}</div>`;
  else if (modal.type === 'edit') content = `<div class="modal-heading"><h2 id="modal-title">编辑题目</h2>${close}</div><label class="sr-only" for="edit-text">题目内容</label><textarea id="edit-text" data-focus="edit" class="edit-input" spellcheck="false">${e(modal.text)}</textarea>${modal.error ? '<div class="edit-error" role="status">识别失败</div>' : ''}<div class="modal-footer"><button class="button secondary" data-action="close-modal">取消</button><button class="button primary" data-action="save-edit">保存</button></div>`;
  else if (modal.type === 'answer-choice') content = `<div class="modal-heading"><h2 id="modal-title">答案存在差异</h2>${close}</div><p class="confirm-message">选择本次练习采用的参考答案。</p><div class="modal-footer"><button class="button secondary" data-action="ai-use-source">采用原文答案</button><button class="button primary" data-action="ai-use-answer">采用 AI 答案</button></div>`;
  else content = `<div class="modal-heading"><h2 id="modal-title">${e(modal.title)}</h2>${close}</div><p class="confirm-message">${e(modal.message)}</p><div class="modal-footer"><button class="button secondary" data-action="close-modal">取消</button><button class="button primary" data-action="confirm">${e(modal.confirmLabel)}</button></div>`;
  return `<div class="modal-backdrop"><section class="modal ${modal.type === 'confirm' ? 'small-modal' : modal.type === 'help' ? 'help-modal' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1">${content}</section></div>`;
}

function helpContent(section: string): string {
  const tabs = [['import', '导入题目'], ['modes', '模式与计时'], ['scores', '设置分值'], ['answer', '作答与复习'], ['ai', 'AI 服务']];
  const contents: Record<string, string> = {
    import: `<h3>准备题目</h3><p>把题目和答案粘贴到“题目文本”，或点击“打开文件”读取 TXT、Markdown。内容会自动识别，顶部名称可按需修改。</p><p>文本框下方显示题数与识别结果。点击识别失败状态可查看原文并修正。通过“最近题目”切换最近三份题目。</p><details class="help-example"><summary>查看文本格式</summary><pre class="format-example">1. 哪项属于可再生能源？\nA. 煤炭 B. 太阳能\n答案：B\n\n2. 地球围绕太阳公转。\n答案：正确（√）\n\n3. 我国的首都是____。\n答案：北京/北京市\n\n4. 简述可再生能源。\n答案：能够持续补充或更新的能源。</pre></details><p class="help-shortcuts">文本编辑：Ctrl+Z 撤销，Ctrl+Y 重做，Ctrl+A 全选，Ctrl+C / X / V 复制、剪切、粘贴。</p>`,
    modes: `<h3>选择作答方式</h3><p>页面顶部横向切换练习、计时或考试模式，点击“开始作答”进入题目。</p><table><thead><tr><th>模式</th><th>计时</th><th>启动方式</th></tr></thead><tbody><tr><td>练习</td><td>累计用时，设置中切换显示计时</td><td>首次填写答案</td></tr><tr><td>计时</td><td>按设置时长倒计时</td><td>首次填写答案</td></tr><tr><td>考试</td><td>按设置时长倒计时</td><td>确认“开始考试”</td></tr></tbody></table><p>开始作答前可返回导入调整内容与设置。作答开始后，导入入口暂停使用；交卷后开放。倒计时到期会自动交卷。</p><p>考试界面集中呈现题目、输入框、倒计时与题号概览。点击“提交”确认交卷，随后查看成绩、答案与解析。</p>`,
    scores: `<h3>设置分值</h3><p>计分标题栏选择“满分制”或“题数制”，并选择按题型计分或合并总分。</p><p><strong>满分制：</strong>按题型时，每类默认 100 分；合并时，整卷默认 100 分。填写题型满分后，该类题目均分对应分值。</p><p><strong>题数制：</strong>每题 1 分，满分随题数计算。合并后，整卷满分等于所有题目数量。</p><p>各题型内展开“单独赋分”，输入题号或题干找到题目，填写该题分值。其余题目均分剩余分数，点击“清除”恢复自动分配。</p><p>多选全部选对得满分，错选得零分。少选可按选对比例或设置的固定比例计分。填空按空均分，简答支持文字对照与手动评分。</p>`,
    answer: `<h3>填写与检查</h3><p>选择题点击选项，多选可选择多项；填空在题干内填写，简答在文本框内填写。</p><p>“检查”显示本题判定，答案保持折叠。“答案与解析”展开参考内容并锁定本题作答。简答存在表达差异时，可对照参考答案填写得分并确认评分。</p><p>右侧答题概览用颜色表示作答状态。点击题号可跳转，题号区域单独滚动。</p><p>完成后点击“提交”查看成绩。练习与计时模式可通过左上方“重新练习”清空本轮作答并开始下一轮。</p>`,
    ai: `<h3>连接模型服务</h3><p>打开“设置”，选择服务商，填写 API Key。点击“获取模型”，在出现的列表中选择模型，也可手动填写模型 ID。点击“检查连接”查看连接结果。</p><p>密钥右侧的“显示 / 隐藏”切换可见状态。“申请密钥”和“接口文档”打开服务商官方页面。</p><h3>选择检查方法</h3><p>“对照原答案”按程序规则核对作答。“混合”以原答案为基准，使用 AI 判断含义和完整性，适合填空同义表达和简答改写。</p><h3>查看 AI 解析</h3><p>题目操作栏的“AI 解析”提供模型讲解，顶部统一选择仅答案、简析或详解。原文缺答案时，检查可获取 AI 答案。设置中的答案策略决定原文与 AI 答案有差异时采用哪份内容。</p><p>设置页的“显示计时”控制练习模式的用时组件。计时和考试模式显示倒计时。答题期间保存的检查方法和答案策略用于下次练习。</p>`,
  };
  return `<nav class="help-tabs" aria-label="使用说明">${slidingSegments('help-tabs', '使用说明页面', section, tabs.map(([value, label]) => ({ value, label, attributes: { 'data-action': 'help-section', 'data-section': value } })))}</nav><div class="help-content">${contents[section] ?? contents.import}</div><p class="help-version">${e(productName)} ${e(productVersion)}</p>`;
}
