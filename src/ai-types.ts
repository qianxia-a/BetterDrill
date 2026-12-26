import type { QuestionKind } from './domain';

export type AiDetail = 'answer' | 'brief' | 'detailed';
export type CheckMethod = 'reference' | 'mixed';
export type CheckMethods = Record<QuestionKind, CheckMethod>;
export const defaultCheckMethods: Readonly<CheckMethods> = { single: 'reference', multiple: 'reference', judgment: 'reference', blank: 'reference', 'short-answer': 'reference' };
export interface AiAnswer {
  correctOptions: string[];
  correctJudgment: boolean | null;
  blanks: string[][];
  referenceAnswer: string;
}
export interface AiResult {
  ok: true;
  answer: AiAnswer;
  explanation: string;
  gradeRatio: number | null;
  detail: AiDetail;
  model: string;
  reviewModel: string;
  inputTokens: number | null;
  outputTokens: number | null;
  attemptKey: string;
  cached?: boolean;
  comparison?: boolean[];
}
export type ConnectionFailure = 'authentication' | 'address' | 'rate-limit' | 'service' | 'timeout' | 'response';
export type AiResponse = AiResult | { ok: false; error: 'configuration' | 'network' | 'answer' | 'cancelled'; reason?: ConnectionFailure; diagnostic?: string };
export interface AiSettings {
  provider: string;
  baseUrl: string;
  model: string;
  reviewModel: string;
  detail: AiDetail;
  answerPriority: 'source' | 'ai' | 'ask';
  hasKey: boolean;
  keyLength: number;
  keyStorage: 'encrypted' | 'session' | 'missing';
  checkMethods: CheckMethods;
}
export const defaultAiSettings: AiSettings = { provider: 'custom', baseUrl: '', model: '', reviewModel: '', detail: 'brief', answerPriority: 'source', hasKey: false, keyLength: 0, keyStorage: 'missing', checkMethods: { ...defaultCheckMethods } };
export interface AiRequest {
  id: string;
  refresh?: boolean;
  task: 'solve' | 'grade' | 'explain' | 'compare';
  detail: AiDetail;
  question: {
    kind: string; stem: string; options: { key: string; text: string }[];
    correctOptions: string[]; correctJudgment: boolean | null; blanks: string[][]; referenceAnswer: string;
  };
  attempt: { selected: string[]; blanks: string[]; response: string } | null;
}
declare global {
  interface Window {
    studyAi?: {
      getSettings(): Promise<AiSettings>;
      revealKey(): Promise<string>;
      saveSettings(settings: Partial<AiSettings> & { apiKey?: string; clearKey?: boolean }): Promise<AiSettings>;
      checkConnection(): Promise<{ ok: true } | Extract<AiResponse, { ok: false }>>;
      listModels(): Promise<{ ok: true; models: string[] } | { ok: false; error: string; diagnostic?: string }>;
      openProviderPage(provider: string, page: 'docs' | 'keys'): Promise<void>;
      run(request: AiRequest): Promise<AiResponse>;
      cancel(id: string): Promise<void>;
    };
  }
}
