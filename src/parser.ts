import { hasReference, kindNames, type ParseResult, type Question, type QuestionKind, type RecognitionFailure } from './domain';

const blankSource = String.raw`(?:_[ \t]*){2,}|＿{2,}|\(\s*\)|（\s*）|\[\s*\]|【\s*】`;
const questionBoundary = '\u001e';
const boundaryEnd = '\u001f';
const answerLine = /(?:[【\[]\s*(?:参考|正确|标准)?答案\s*[】\]][ \t]*[:：=]?|(?:(?<![A-Za-z0-9\u3400-\u9fff])(?:参考|正确|标准))?答案[ \t]*(?:[:：=]|[ \t]+(?![ \t]|(?:参考|正确|标准)?答案[ \t]*[:：=])(?=\S))|正确选项[ \t]*[:：=]?|\banswer[ \t]*[:：=]|^答[ \t]*[:：=])/i;
const explanationLine = /(?:[【\[]\s*(?:答案)?解析\s*[】\]]\s*[:：=]?|(?:答案解析|解析|解答说明)\s*[:：=]|\bexplanation\s*[:：=])/i;
const questionNumber = /^\s*(?:第\s*(\d+)\s*题\s*[:：.、]?|[（(](\d+)[）)]\s*|(\d+)[、．:：)）]\s*|(\d+)\.(?!\d)\s*|(\d+)[\t \u3000]+(?=\S))/;

interface Section { title: string; hint: string; expected: number | null }
interface Block { number: string; lines: string[]; hint: string; section: Section | null; sourceStart: number }

export interface RecognitionCheckpoint { sourceStart: number; questionIndex: number; hint: string }
export interface ParsedDocument {
  result: ParseResult;
  checkpoints: RecognitionCheckpoint[];
  hasAnswerBank: boolean;
}

interface SourceLine { sourceStart: number; preparedStart: number; preparedEnd: number; originalOffset: (offset: number) => number }

function prepareSource(source: string): { text: string; lines: SourceLine[] } {
  const parts: string[] = [];
  const lines: SourceLine[] = [];
  let length = 0;
  for (const match of source.matchAll(/[^\r\n\u2028\u2029]*(?:\r\n|[\r\n\u2028\u2029]|$)/g)) {
    if (!match[0]) continue;
    let text = match[0];
    const stages: { outputStart: number; outputEnd: number; inputStart: number; inputEnd: number; delta: number }[][] = [];
    const replace = (expression: RegExp, replacement: string | ((value: string) => string)): void => {
      const edits: typeof stages[number] = [];
      let delta = 0;
      text = text.replace(expression, (value: string, ...arguments_: (string | number)[]) => {
        const offset = arguments_[arguments_.length - 2] as number;
        const output = typeof replacement === 'function' ? replacement(value) : replacement.replace(/\$(\d)/g, (_, group: string) => String(arguments_[Number(group) - 1] ?? ''));
        if (value.length !== output.length) {
          const outputStart = offset + delta;
          delta += output.length - value.length;
          edits.push({ outputStart, outputEnd: outputStart + output.length, inputStart: offset, inputEnd: offset + value.length, delta });
        }
        return output;
      });
      if (edits.length) stages.push(edits);
    };
    replace(/\r\n?|[\u2028\u2029]/g, '\n');
    replace(/[\u001e\u001f\uFEFF\u200B-\u200D\u2060]/g, '');
    replace(/\u00a0/g, ' ');
    replace(/[０-９Ａ-Ｈａ-ｈ]/g, value => value.normalize('NFKC'));
    replace(/答[ \t]+案/g, '答案'); replace(/解[ \t]+析/g, '解析');
    replace(/\*\*([^*\n]+)\*\*/g, '$1');
    replace(/<br\s*\/?>|<\/(?:p|div)>/gi, '\n'); replace(/&nbsp;|&#160;/gi, ' ');
    replace(/(^|\n)[ \t]*(?:题目|题|Q)\s*(\d+)\s*[:：.、)）-]?\s*/gi, '$1$2. ');
    replace(/([一二三四五六七八九十]+[、.．]\s*(?:单项选择题|多项选择题|单选题|多选题|选择题|判断题|填空题|简答题|计算题|论述题|问答题)(?:\s*[（(][^）)\n]*[）)])?)/g, '\n$1\n');
    const originalOffset = (offset: number): number => {
      let position = offset;
      for (let stage = stages.length - 1; stage >= 0; stage--) {
        const edits = stages[stage];
        let left = 0, right = edits.length - 1, latest = -1;
        while (left <= right) {
          const middle = (left + right) >>> 1;
          if (edits[middle].outputStart <= position) { latest = middle; left = middle + 1; }
          else right = middle - 1;
        }
        if (latest >= 0) {
          const edit = edits[latest];
          position = position >= edit.outputEnd ? position - edit.delta : edit.inputStart + Math.min(position - edit.outputStart, edit.inputEnd - edit.inputStart);
        }
      }
      return position;
    };
    parts.push(text);
    lines.push({ sourceStart: match.index ?? 0, preparedStart: length, preparedEnd: length + text.length, originalOffset });
    length += text.length;
  }
  return { text: parts.join(''), lines };
}

function normalizeSource(source: string): string {
  const prepared = prepareSource(source);
  let text = prepared.text;
  const candidatePattern = /第\s*\d+\s*题\s*[:：.、]?|[（(]\d+[）)]|(?<!\d)\d+[.、．)）](?!\d)|(?<!\d)\d+[\t \u3000]+(?=[【\[（(\u4e00-\u9fff])/g;
  const candidates = [...text.matchAll(candidatePattern)];
  const answerPositions = [...text.matchAll(new RegExp(answerLine.source, 'gmi'))].map(match => match.index ?? 0);
  const explanationPositions = [...text.matchAll(new RegExp(explanationLine.source, 'gmi'))].map(match => match.index ?? 0);
  const summaryPosition = text.search(/(?:参考答案与解析|答案与解析|参考答案|标准答案|答案汇总|(?:^|\n)答案)[ \t]*[:：]?[ \t\n]*(?=[（(]?\d+[.、．)）])/m);
  const positions: { position: number; sourceStart: number }[] = [];
  let preparedLine = 0;
  let cursor = 0;
  let lineHasContent = false;
  let previousNumber: number | null = null;
  let previousBoundary = -1;
  let answerCursor = 0;
  let lastAnswer = -1;
  let explanationCursor = 0;
  let lastExplanation = -1;
  candidates.forEach((match, index) => {
    let position = match.index ?? 0;
    for (; cursor < position; cursor++) {
      if (text[cursor] === '\n') lineHasContent = false;
      else if (/\S/.test(text[cursor])) lineHasContent = true;
    }
    const segment = text.slice(position + match[0].length, candidates[index + 1]?.index ?? text.length);
    const atLineStart = !lineHasContent;
    while (answerCursor < answerPositions.length && answerPositions[answerCursor] < position) lastAnswer = answerPositions[answerCursor++];
    while (explanationCursor < explanationPositions.length && explanationPositions[explanationCursor] < position) lastExplanation = explanationPositions[explanationCursor++];
    const afterAnswer = lastAnswer > previousBoundary;
    const digits = match[0].match(/\d+/)?.[0] ?? '';
    let number = Number(digits);
    const expected = previousNumber === null ? null : previousNumber + 1;
    if (expected !== null && afterAnswer && /^\d+[.、．)）]/.test(match[0]) && digits.length > String(expected).length && digits.endsWith(String(expected))) {
      position += digits.length - String(expected).length;
      number = expected;
    }
    const evidence = answerLine.test(segment) || /A[.．、:：)）][\s\S]*B[.．、:：)）]/.test(segment) || /[?？]/.test(segment) || blankParts(segment).length > 1;
    const bare = /^\d+[\t \u3000]+$/.test(match[0]);
    const summaryQuestion = summaryPosition > position && number === expected;
    const startsQuestion = previousNumber === null ? atLineStart || evidence : summaryQuestion || afterAnswer && (number === expected || number === 1 || atLineStart && !bare) || atLineStart && number === expected && evidence;
    if (startsQuestion && (lastExplanation <= previousBoundary || evidence)) {
      while (preparedLine + 1 < prepared.lines.length && prepared.lines[preparedLine].preparedEnd <= position) preparedLine++;
      const line = prepared.lines[preparedLine];
      const sourceStart = line ? line.sourceStart + line.originalOffset(position - line.preparedStart) : -1;
      positions.push({ position, sourceStart }); previousBoundary = position; previousNumber = number;
    }
  });
  const parts: string[] = [];
  let previous = 0;
  positions.forEach(({ position, sourceStart }) => { parts.push(text.slice(previous, position), '\n', questionBoundary, String(sourceStart), boundaryEnd); previous = position; });
  parts.push(text.slice(previous));
  text = parts.join('');
  const markerPattern = new RegExp(`(${explanationLine.source}|${answerLine.source})`, 'gi');
  return text.replace(markerPattern, '\n$1').replace(/\n[ \t]*\n+/g, '\n\n');
}

export function blankParts(stem: string): string[] {
  return stem.split(new RegExp(blankSource, 'g'));
}

export function parseJudgment(answer: string): boolean | null {
  const value = answer.normalize('NFKC').trim().replace(/[。.;；]+$/, '').replace(/[\s()【】\[\]、,，/]+/g, '').toLowerCase();
  if (/^(?:正确|正確|对|對|是|真|√|✓|✔|true|t)+$/.test(value)) return true;
  if (/^(?:错误|錯誤|错|錯|否|假|×|✗|✘|false|f|x)+$/.test(value)) return false;
  return null;
}

function typeHint(text: string): QuestionKind | 'unsupported' | null {
  if (/计算题/.test(text)) return 'unsupported';
  if (/简答|论述|问答题/.test(text)) return 'short-answer';
  if (/多项选择|多选/.test(text)) return 'multiple';
  if (/单项选择|单选/.test(text)) return 'single';
  if (/判断/.test(text)) return 'judgment';
  if (/填空/.test(text)) return 'blank';
  return null;
}

function splitAnswerList(answer: string, separators: string): string[] {
  const closing: string[] = [];
  const pairs: Record<string, string> = { '(': ')', '（': '）', '[': ']', '【': '】', '“': '”', '‘': '’', '"': '"' };
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < answer.length; index++) {
    const character = answer[index];
    if (closing.length && character === closing[closing.length - 1]) closing.pop();
    else if (pairs[character]) closing.push(pairs[character]);
    else if (!closing.length && separators.includes(character)) {
      parts.push(answer.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(answer.slice(start).trim());
  return parts.filter(Boolean);
}

export function parseBlankAnswers(answer: string, expectedCount?: number): string[][] {
  let parts = expectedCount === 1 ? [answer.trim()].filter(Boolean) : splitAnswerList(answer, ';；\n');
  if (expectedCount && expectedCount > 1 && parts.length !== expectedCount) {
    const numbered = [...answer.matchAll(/(?:^|\s)[（(]?(\d+)[）).、]\s*/g)];
    if (numbered.length === expectedCount && numbered.every((match, index) => Number(match[1]) === index + 1)) parts = numbered.map((match, index) => answer.slice((match.index ?? 0) + match[0].length, numbered[index + 1]?.index).trim());
    for (const separators of [';；\n、', ';；\n、，,']) {
      if (parts.length === expectedCount) break;
      const candidate = splitAnswerList(answer, separators);
      if (candidate.length === expectedCount) { parts = candidate; break; }
    }
  }
  return parts.map(value => {
    const clean = expectedCount === 1 ? value.trim() : value.replace(/^\s*(?:[（(]\d+[）)]|\d+[）)、]|\d+\.(?!\d))\s*/, '').trim();
    return clean.split(/[|/]|\s+或\s+/).map(item => item.trim()).filter(Boolean);
  });
}

function optionKeys(answer: string): string[] {
  const normalized = answer.normalize('NFKC').toUpperCase().trim();
  const simple = normalized.replace(/^[（(]|[）)。.;；]$/g, '').replace(/[\s,，、;；/和及与]+/g, '');
  if (/^[A-H]+$/.test(simple)) return [...new Set(simple.split(''))].sort();
  const leading = normalized.match(/^(?:选|选择)?\s*([A-H])[.、:：)）]?\s*[^A-H]*$/);
  return leading ? [leading[1]] : [];
}

function extractAnswerBank(lines: string[]) {
  const header = /^(?:参考答案与解析|答案与解析|参考答案|标准答案|答案汇总|答案)\s*[:：]?\s*/;
  const index = lines.findIndex((line, i) => {
    const trimmed = line.trim();
    const match = trimmed.match(header);
    if (!match || /^答案\s*[:：]/.test(trimmed)) return false;
    const remainder = trimmed.slice(match[0].length);
    return /^\s*\d+[.、．)）]/.test(remainder) || (!remainder && lines.slice(i + 1).some(item => questionNumber.test(item.replace(/\u001e-?\d+\u001f/, ''))));
  });
  const bank = new Map<string, string>();
  if (index < 0) return { lines, bank };
  const tail = [lines[index].trim().replace(header, ''), ...lines.slice(index + 1)].join('\n').replace(/\u001e-?\d+\u001f/g, '');
  const matches = [...tail.matchAll(/(?<!\d)(?:[（(](\d+)[）)]|(\d+)[.、．)）](?!\d))\s*/g)];
  matches.forEach((match, i) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[i + 1]?.index ?? tail.length;
    const number = match[1] || match[2];
    bank.set(number, bank.has(number) ? '' : tail.slice(start, end).trim());
  });
  return { lines: lines.slice(0, index), bank };
}

function splitBlocks(lines: string[], initialHint = '', questionOffset = 0): { blocks: Block[]; sections: Section[] } {
  const blocks: Block[] = [];
  const sections: Section[] = [];
  let current: Block | null = null;
  let hint = initialHint;
  let section: Section | null = null;
  let boundary = false;
  const flush = () => {
    if (current?.lines.some(line => line.trim())) blocks.push(current);
    current = null;
  };
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const raw = lines[lineIndex];
    const marker = raw.match(/^\s*\u001e(-?\d+)\u001f/);
    const marked = Boolean(marker);
    const line = raw.trim().replace(/\u001e-?\d+\u001f/, '').replace(/^#{1,6}\s*/, '').replace(/^\*\*(.+)\*\*$/, '$1');
    if (!line) { boundary = true; continue; }
    const heading = line.match(/^(?:[一二三四五六七八九十\d]+[、.．]\s*)?(单项选择题|多项选择题|单选题|多选题|选择题|判断题|填空题|简答题|计算题|论述题|问答题)(?:\s*[（(]([^）)]*)[）)]\s*)?[:：]?\s*$/);
    if (heading) {
      flush();
      hint = heading[1];
      const declared = heading[2]?.match(/(\d+)\s*题/);
      section = { title: line, hint, expected: declared ? Number(declared[1]) : null };
      sections.push(section);
      boundary = false;
      continue;
    }
    const numbered = marked ? line.match(questionNumber) : null;
    let answerContinuation = false;
    if (numbered && /^[（(]/.test(line) && current?.lines.some(item => answerLine.test(item))) {
      const following: string[] = [];
      for (let nextIndex = lineIndex + 1; nextIndex < lines.length && !questionNumber.test(lines[nextIndex]); nextIndex++) following.push(lines[nextIndex]);
      answerContinuation = !answerLine.test(following.join('\n')) && !/[?？]|_{2,}/.test(line);
    }
    if (numbered && !answerContinuation) {
      flush();
      current = { number: numbered[1] || numbered[2] || numbered[3] || numbered[4] || numbered[5], hint, section, sourceStart: Number(marker![1]), lines: [line.slice(numbered[0].length)] };
    } else {
      if (boundary && current && current.lines.some(item => answerLine.test(item)) && !answerLine.test(line) && !explanationLine.test(line) && /[?？]|_{2,}|^[【\[](?:单选|多选|判断|填空|简答)/.test(line) && !/^[A-HＡ-Ｈ][.、．:：)）]/.test(line)) flush();
      if (!current) current = { number: String(blocks.length + questionOffset + 1), hint, section, sourceStart: -1, lines: [] };
      current.lines.push(line);
    }
    boundary = false;
  }
  flush();
  return { blocks, sections };
}

function readBlock(block: Block, bankAnswer: string | undefined, index: number): Question | null {
  const content: string[] = [];
  const answer: string[] = [];
  const explanation: string[] = [];
  let mode: 'content' | 'answer' | 'explanation' = 'content';
  for (const line of block.lines) {
    const explanationMatch = line.match(explanationLine);
    if (mode === 'explanation') {
      explanation.push(explanationMatch?.index === 0 ? line.slice(explanationMatch[0].length).trim() : line);
      continue;
    }
    const answerMatch = line.match(answerLine) ?? line.match(/^[ \t]*(?:参考|正确|标准)?答案[ \t]*$/);
    if (explanationMatch && (!answerMatch || (explanationMatch.index ?? 0) <= (answerMatch.index ?? 0))) {
      const before = line.slice(0, explanationMatch.index).trim();
      if (before) (mode === 'answer' ? answer : content).push(before);
      explanation.push(line.slice((explanationMatch.index ?? 0) + explanationMatch[0].length).trim());
      mode = 'explanation';
    } else if (answerMatch) {
      const before = line.slice(0, answerMatch.index).trim();
      if (before) content.push(before);
      const rest = line.slice((answerMatch.index ?? 0) + answerMatch[0].length);
      const inlineExplanation = rest.match(explanationLine);
      if (inlineExplanation) {
        answer.push(rest.slice(0, inlineExplanation.index).trim());
        explanation.push(rest.slice((inlineExplanation.index ?? 0) + inlineExplanation[0].length).trim());
        mode = 'explanation';
      } else { answer.push(rest.trim()); mode = 'answer'; }
    } else if (mode === 'answer') answer.push(line);
    else content.push(line);
  }

  let implicitAnswer = '';
  if (!answer.length && !bankAnswer && content.length > 1) {
    const tail = content.at(-1)?.trim() ?? '';
    if (parseJudgment(tail) !== null || (optionKeys(tail).length && content.slice(0, -1).some(line => /[A-Ha-h][.．、:：)）]/.test(line)))) implicitAnswer = content.pop()!.trim();
  }
  const rawStem = content.join('\n');
  const explicitHint = typeHint(rawStem.match(/^[【[（(]\s*([^】\]）)]+)[】\]）)]/)?.[1] ?? '') ?? typeHint(block.hint);
  if (explicitHint === 'unsupported') return null;
  let stemAndOptions = rawStem.replace(/^[【[（(]\s*(?:单项选择题?|多项选择题?|单选题?|多选题?|选择题?|判断题?|填空题?|简答题?|问答题?|论述题?)\s*[】\]）)]\s*/, '');
  let rawAnswer = answer.join('\n').trim() || bankAnswer || implicitAnswer;
  const bankExplanation = rawAnswer.match(explanationLine);
  if (bankExplanation) {
    explanation.push(rawAnswer.slice((bankExplanation.index ?? 0) + bankExplanation[0].length).trim());
    rawAnswer = rawAnswer.slice(0, bankExplanation.index).trim();
  }
  rawAnswer = rawAnswer.replace(/[。；;]$/, '').trim();
  const options: Question['options'] = [];
  const optionCandidates = [...stemAndOptions.matchAll(/(?:[（(\[]([A-Ha-h])[）)\]]|([A-Ha-h])[.、．:：)）]|(?<![A-Za-z])([A-Ha-h])(?:[ \t]+(?=\S)|(?=[\u4e00-\u9fff])))\s*/g)].filter(match => {
    const position = match.index ?? 0;
    const key = match[1] || match[2] || match[3];
    if (key.toLowerCase() === key && /[A-Za-z]/.test(stemAndOptions[position - 1] ?? '')) return false;
    return /\s$/.test(match[0]) || !/[A-Z]\.$/.test(stemAndOptions.slice(Math.max(0, position - 2), position));
  });
  const keyOf = (match: RegExpMatchArray) => (match[1] || match[2] || match[3]).toUpperCase();
  const chain = (candidates: RegExpMatchArray[]): RegExpMatchArray[] => {
    let current: RegExpMatchArray[] = [];
    let best: RegExpMatchArray[] = [];
    candidates.forEach(match => {
      const key = keyOf(match);
      if (key === 'A') current = [match];
      else if (current.length && key === String.fromCharCode(65 + current.length)) current.push(match);
      else if (current.length > 1 && key === keyOf(current[current.length - 1])) current[current.length - 1] = match;
      if (current.length >= 2 && current.length >= best.length) best = [...current];
    });
    return best;
  };
  const strictMatches = chain(optionCandidates.filter(match => Boolean(match[1] || match[2])));
  const weakMatches = chain(optionCandidates);
  const weakPrefix = stemAndOptions.slice(0, weakMatches[0]?.index ?? 0);
  const weakAllowed = explicitHint !== 'blank' && optionKeys(rawAnswer).length > 0 && (/^$|[\n?？。:：]\s*$/.test(weakPrefix) || explicitHint === 'single' || explicitHint === 'multiple');
  const matches = strictMatches.length >= 2 ? strictMatches : weakAllowed ? weakMatches : [];
  if (matches.length >= 2) {
    matches.forEach((match, i) => {
      const start = (match.index ?? 0) + match[0].length;
      const end = matches[i + 1]?.index ?? stemAndOptions.length;
      options.push({ key: (match[1] || match[2] || match[3]).toUpperCase(), text: stemAndOptions.slice(start, end).trim() });
    });
    stemAndOptions = stemAndOptions.slice(0, matches[0].index).trim();
  }
  let keys = optionKeys(rawAnswer);
  if (!keys.length && rawAnswer && options.length) {
    const canonical = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').replace(/[。.;；]$/, '');
    const exact = options.find(option => canonical(option.text) === canonical(rawAnswer));
    if (exact) keys = [exact.key];
  }
  if (!rawAnswer) {
    const tail = stemAndOptions.split('\n').at(-1)?.trim() ?? '';
    if ((options.length && optionKeys(tail).length) || (!options.length && parseJudgment(tail) !== null)) {
      rawAnswer = tail;
      keys = optionKeys(rawAnswer);
      stemAndOptions = stemAndOptions.slice(0, stemAndOptions.lastIndexOf(tail)).trim();
    }
  }
  if (!rawAnswer && options.length) {
    const embedded = stemAndOptions.match(/[（(]\s*([A-HＡ-Ｈ](?:[\s,，、]*[A-HＡ-Ｈ])*)\s*[）)]/);
    if (embedded) {
      rawAnswer = embedded[1];
      keys = optionKeys(rawAnswer);
      stemAndOptions = stemAndOptions.replace(embedded[0], '（ ）');
    }
  }
  let judgment = parseJudgment(rawAnswer);
  if (!rawAnswer && !options.length) {
    const embedded = stemAndOptions.match(/[（(]\s*(正确|错误|对|错|√|×|✓|✗)\s*[）)]/);
    if (embedded) {
      judgment = parseJudgment(embedded[1]);
      stemAndOptions = stemAndOptions.replace(embedded[0], '（ ）');
    }
  }
  const hasBlanks = blankParts(stemAndOptions).length > 1;
  const openQuestion = (/[?？]\s*$/.test(stemAndOptions) || explicitHint === 'short-answer') && /什么|什麼|哪[个一位里裡种種项項年本家]|谁|誰|何时|何時|何处|何處|多少|几[个年次]|幾|为什么|為什麼|如何|\b(?:what|who|when|where|why|how)\b/i.test(stemAndOptions);
  const binaryQuestion = /是否|对错|正误|對錯|正誤|\btrue\b|\bfalse\b/i.test(stemAndOptions);
  const judgmentContext = (explicitHint === 'judgment' || !openQuestion || binaryQuestion) && (!hasBlanks || explicitHint === 'judgment' || /[（(]\s*[）)]\s*[。.!！?？]?$/.test(stemAndOptions));
  const inferredWritten = /^(?:简述|简要|解释|说明|论述|比较|分析|列举|概述|如何|为什么|何谓|什么|试述|谈谈)/.test(stemAndOptions);
  const inferredJudgment = !rawAnswer && (explicitHint === 'judgment' || /[。.!！]\s*[（(]\s*[）)]\s*$/.test(stemAndOptions));
  const kind = options.length >= 2 ? (keys.length > 1 || explicitHint === 'multiple' || !rawAnswer && /哪些|多项|多选/.test(stemAndOptions) ? 'multiple' : 'single') : inferredJudgment || judgment !== null && judgmentContext ? 'judgment' : hasBlanks ? 'blank' : rawAnswer || inferredWritten || openQuestion ? 'short-answer' : explicitHint;
  if (!kind) return null;
  if (kind === 'short-answer' && /^(?:计算|求解|求出|calculate\b|compute\b|solve\b)/i.test(stemAndOptions)) return null;
  return {
    id: `q-${index + 1}`, number: block.number, kind, stem: stemAndOptions,
    options, correctOptions: keys, correctJudgment: judgment,
    blanks: kind === 'blank' ? rawAnswer ? parseBlankAnswers(rawAnswer, blankParts(stemAndOptions).length - 1) : Array.from({ length: blankParts(stemAndOptions).length - 1 }, () => []) : [],
    explanation: explanation.join('\n').trim(),
    referenceAnswer: kind === 'short-answer' ? rawAnswer : '',
    answerOrigin: rawAnswer || judgment !== null ? 'source' : 'missing',
  };
}

export function validateQuestion(question: Question): string[] {
  const issues: string[] = [];
  const missing = question.answerOrigin === 'missing';
  if (!question.stem.trim()) issues.push('请补充题干');
  if (question.kind === 'single' || question.kind === 'multiple') {
    if (question.options.length < 2) issues.push('选择题需要至少两个选项');
    if (question.options.some(option => !option.text.trim())) issues.push('请补充选项内容');
    if (new Set(question.options.map(option => option.key)).size !== question.options.length) issues.push('选项编号需要各自独立');
    if (!missing && !question.correctOptions.length) issues.push('请补充标准答案');
    if (!missing && question.kind === 'single' && question.correctOptions.length !== 1) issues.push('单选题需要选定一项标准答案');
    if (question.correctOptions.some(key => !question.options.some(option => option.key === key))) issues.push('标准答案需要对应现有选项');
  }
  if (!missing && question.kind === 'judgment' && question.correctJudgment === null) issues.push('判断题标准答案请填写“正确”或“错误”');
  if (!missing && question.kind === 'short-answer' && !question.referenceAnswer.trim()) issues.push('识别失败');
  if (question.kind === 'blank') {
    const count = blankParts(question.stem).length - 1;
    if (!count) issues.push('请在题干中用 ____ 标记填空位置');
    if (count !== question.blanks.length) issues.push(`题干有 ${count} 处填空，请提供 ${count} 组答案`);
    if (!missing && question.blanks.some(answers => !answers.length || answers.every(answer => !answer.trim()))) issues.push('请补充每处填空的标准答案');
  }
  return issues;
}

export function extractDocumentTitle(source: string): { title: string; body: string } {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const first = lines.findIndex(line => line.trim());
  if (first < 0) return { title: '', body: source };
  const line = lines[first].trim().replace(/^\uFEFF/, '');
  const inlineBoundary = line.match(/第\s*\d+\s*题|[（(]\d+[）)]|\d+[.、．](?!\d)/);
  const inlineTitle = inlineBoundary && (inlineBoundary.index ?? 0) > 0 ? line.slice(0, inlineBoundary.index).trim() : '';
  const candidate = (inlineTitle || line).replace(/^#{1,6}\s*/, '').replace(/^\*\*(.+)\*\*$/, '$1').trim();
  const section = /^(?:[一二三四五六七八九十\d]+[、.．]\s*)?(?:单项选择题|多项选择题|单选题|多选题|选择题|判断题|填空题|简答题|计算题|论述题|问答题)(?:\s*[（(].*[）)])?[:：]?$/;
  const next = inlineTitle ? line.slice(inlineBoundary!.index) : lines.slice(first + 1).find(item => item.trim())?.trim() ?? '';
  const looksLikeHeading = /^#{1,6}\s+/.test(line) || /试卷|习题|题库|练习|测试|考试|复习|exam|quiz|practice|questions/i.test(candidate) || (questionNumber.test(next) || section.test(next));
  if (candidate.length > 80 || !candidate || section.test(candidate) || questionNumber.test(candidate) || /^[【\[（(](?:单选|多选|选择|判断|填空|简答|计算|论述|问答)/.test(candidate) || /姓名|班级|学号|考号|答题须知|考试时间|满分\s*[:：]/.test(candidate) || answerLine.test(candidate) || /[?？。！!]|_{2,}/.test(candidate) || !looksLikeHeading) return { title: '', body: source };
  const titleStart = source.indexOf(line);
  const titleEnd = titleStart + (inlineTitle ? inlineBoundary!.index! : line.length);
  return { title: candidate, body: source.slice(0, titleStart) + ' '.repeat(titleEnd - titleStart) + source.slice(titleEnd) };
}

export function titleFromFileName(fileName: string): string {
  const title = fileName.replace(/\.[^.]+$/, '').trim();
  return /^(?:已粘贴的文本|粘贴文本|新建文本文档(?:\s*\(\d+\))?|未命名|untitled|document|text|pasted[-_ ]?text|[a-f\d-]{16,})$/i.test(title) ? '' : title.slice(0, 80);
}

export function parseDocument(source: string, context: { hint?: string; questionOffset?: number; extractTitle?: boolean } = {}): ParsedDocument {
  const document = context.extractTitle === false ? { title: '', body: source } : extractDocumentTitle(source);
  const { lines, bank } = extractAnswerBank(normalizeSource(document.body).split('\n'));
  const { blocks } = splitBlocks(lines, context.hint, context.questionOffset);
  const questions: Question[] = [];
  const failures: RecognitionFailure[] = [];
  const occurrences = new Map<string, number>();
  blocks.forEach(block => occurrences.set(block.number, (occurrences.get(block.number) ?? 0) + 1));
  blocks.forEach((block, index) => {
    const questionIndex = index + (context.questionOffset ?? 0);
    const question = readBlock(block, occurrences.get(block.number) === 1 ? bank.get(block.number) : undefined, questionIndex);
    if (question && validateQuestion(question).length === 0) {
      questions.push(question);
    }
    else failures.push({ id: `q-${questionIndex + 1}`, number: block.number, source: `${block.hint ? `【${block.hint}】` : ''}${block.lines.join('\n')}` });
  });
  return {
    result: { questions, failures, total: questions.length + failures.length, title: document.title },
    checkpoints: blocks.flatMap((block, index) => block.sourceStart >= 0 ? [{ sourceStart: block.sourceStart, questionIndex: index + (context.questionOffset ?? 0), hint: block.hint }] : []),
    hasAnswerBank: bank.size > 0 || /^\s*(?:参考答案与解析|答案与解析|参考答案|标准答案|答案汇总|答案)\s*[:：]?\s*$/m.test(source),
  };
}

export function parseText(source: string): ParseResult {
  return parseDocument(source).result;
}

export function answerText(question: Question): string {
  if (!hasReference(question)) return '待获取答案';
  if (question.kind === 'short-answer') return question.referenceAnswer;
  if (question.kind === 'judgment') return question.correctJudgment === null ? '待补充' : question.correctJudgment ? '正确' : '错误';
  if (question.kind === 'blank') return question.blanks.map((answers, index) => `第 ${index + 1} 空：${answers.join(' / ')}`).join('\n');
  return question.correctOptions.map(key => `${key} ${question.options.find(option => option.key === key)?.text ?? ''}`).join('\n');
}

export function serializeQuestion(question: Question): string {
  const options = question.options.map(option => `${option.key}. ${option.text}`).join('\n');
  const answer = question.kind === 'short-answer' ? question.referenceAnswer : question.kind === 'blank' ? question.blanks.map(answers => answers.join('/')).join('；') : question.kind === 'judgment' ? (question.correctJudgment === null ? '' : question.correctJudgment ? '正确' : '错误') : question.correctOptions.join('、');
  return `【${kindNames[question.kind]}】${question.stem}${options ? `\n${options}` : ''}\n答案：${answer}${question.explanation ? `\n解析：${question.explanation}` : ''}`;
}
