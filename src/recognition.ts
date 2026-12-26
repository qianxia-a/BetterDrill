import type { ParseResult, Question, RecognitionFailure } from './domain';
import { parseDocument, serializeQuestion, type ParsedDocument } from './parser';

function signature(item: Question | RecognitionFailure): string {
  return `${item.number}\n${'kind' in item ? serializeQuestion(item) : item.source}`;
}

export interface RecognitionUpdate {
  result: ParseResult;
  mode: 'full' | 'incremental' | 'unchanged';
  processedCharacters: number;
}

export class DocumentRecognizer {
  private source = '';
  private document: ParsedDocument | null = null;
  private rawResult: ParseResult | null = null;
  private corrections = new Map<string, { original: string; question: Question }>();

  reset(): void {
    this.source = '';
    this.document = null;
    this.rawResult = null;
    this.corrections.clear();
  }

  adoptResult(result: ParseResult): void {
    if (!this.document || !this.rawResult) return;
    const originals = new Map<string, Question | RecognitionFailure>([...this.rawResult.questions, ...this.rawResult.failures].map(item => [item.id, item]));
    result.questions.forEach(question => {
      const original = originals.get(question.id);
      if (original && signature(original) !== signature(question)) this.corrections.set(question.id, { original: signature(original), question });
      else this.corrections.delete(question.id);
    });
    this.document = { ...this.document, result };
  }

  update(source: string): RecognitionUpdate {
    const previous = this.document;
    const previousRaw = this.rawResult;
    if (previous && source === this.source) return { result: previous.result, mode: 'unchanged', processedCharacters: 0 };
    const append = Boolean(previous && source.length > this.source.length && source.startsWith(this.source));
    const globalAnswerChange = /参考答案|标准答案|答案汇总|答案与解析/.test(source.slice(Math.max(0, this.source.length - 12)));
    const checkpoints = previous?.checkpoints.filter(checkpoint => checkpoint.questionIndex <= previous.result.total - 2) ?? [];
    const checkpoint = checkpoints.at(-1);
    let document: ParsedDocument;
    let mode: RecognitionUpdate['mode'];
    let processedCharacters: number;
    if (append && previous && checkpoint && !previous.hasAnswerBank && !globalAnswerChange) {
      const tailSource = source.slice(checkpoint.sourceStart);
      const tail = parseDocument(tailSource, { hint: checkpoint.hint, questionOffset: checkpoint.questionIndex, extractTitle: false });
      if (tail.hasAnswerBank) {
        document = parseDocument(source);
        mode = 'full';
        processedCharacters = source.length;
      } else {
        const inPrefix = (item: { id: string }) => Number(item.id.slice(2)) <= checkpoint.questionIndex;
        document = {
          result: {
            title: previous.result.title,
            questions: [...(previousRaw ?? previous.result).questions.filter(inPrefix), ...tail.result.questions],
            failures: [...(previousRaw ?? previous.result).failures.filter(inPrefix), ...tail.result.failures],
            total: checkpoint.questionIndex + tail.result.total,
          },
          checkpoints: [
            ...previous.checkpoints.filter(item => item.questionIndex < checkpoint.questionIndex),
            ...tail.checkpoints.map(item => ({ ...item, sourceStart: item.sourceStart + checkpoint.sourceStart })),
          ],
          hasAnswerBank: false,
        };
        mode = 'incremental';
        processedCharacters = tailSource.length;
      }
    } else {
      document = parseDocument(source);
      mode = 'full';
      processedCharacters = source.length;
    }
    this.rawResult = document.result;
    if (this.corrections.size) {
      const originals = new Map<string, Question | RecognitionFailure>([...document.result.questions, ...document.result.failures].map(item => [item.id, item]));
      const replacements = new Map<string, Question>();
      this.corrections.forEach((correction, id) => {
        const original = originals.get(id);
        if (original && signature(original) === correction.original) replacements.set(id, correction.question);
        else this.corrections.delete(id);
      });
      document.result = {
        ...document.result,
        questions: [...document.result.questions.filter(item => !replacements.has(item.id)), ...replacements.values()].sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2))),
        failures: document.result.failures.filter(item => !replacements.has(item.id)),
      };
    }
    this.source = source;
    this.document = document;
    return { result: document.result, mode, processedCharacters };
  }
}
