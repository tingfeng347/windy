import Type from "typebox";
import type { Static } from "typebox";

export class WindyError extends Error {
  constructor(message: string, readonly code = "invalid_input", readonly status = 400) {
    super(message);
    this.name = "WindyError";
  }
}

export type Cohort = "engaged" | "recent" | "provided";
export type EvidenceKind = "transcript" | "description" | "comment";

export interface ResearchInput {
  keyword: string;
  relatedKeywords: string[];
  links: string[];
}

export interface Product {
  sku: string;
  name: string;
  facts: string[];
  assets: string[];
}

export interface Video {
  id: string;
  url: string;
  title: string;
  description: string;
  transcript: string;
  author?: string;
  publishedAt?: string;
  likes?: number;
  cohorts: Cohort[];
}

export interface Evidence {
  id: string;
  videoId: string;
  kind: EvidenceKind;
  excerpt: string;
}

export interface Sampling {
  keyword: string;
  sort: Exclude<Cohort, "provided">;
  days: 7;
  collected: number;
}

const text = (maxLength: number) => Type.String({ minLength: 1, maxLength });
const citations = Type.Array(Type.String({ pattern: "^E[1-9][0-9]*$" }), { minItems: 1, maxItems: 8 });
export const analysisSchema = Type.Object({
  summary: text(1600),
  patterns: Type.Array(Type.Object({
    kind: Type.Union([Type.Literal("transcript"), Type.Literal("description"), Type.Literal("comment")]),
    title: text(100), observation: text(500), evidenceIds: citations,
  }), { maxItems: 12 }),
  questions: Type.Array(Type.Object({ question: text(180), evidenceIds: citations }), { maxItems: 10 }),
}, { additionalProperties: false });
export type Analysis = Static<typeof analysisSchema>;

export const copySchema = Type.Object({
  drafts: Type.Array(Type.Object({
    angle: text(120), title: text(100), description: text(500), script: text(1600),
    shots: Type.Array(text(240), { minItems: 2, maxItems: 10 }),
    productCardHint: text(220),
    evidenceIds: Type.Array(Type.String({ pattern: "^E[1-9][0-9]*$" }), { maxItems: 8 }),
    factIds: Type.Array(Type.String({ pattern: "^F[1-9][0-9]*$" }), { maxItems: 12 }),
    checks: Type.Array(text(200), { maxItems: 10 }),
  }), { minItems: 5, maxItems: 5 }),
}, { additionalProperties: false });

export type DraftContent = Static<typeof copySchema>["drafts"][number];
export type Draft = DraftContent & { id: string; status: "ready" | "needs_verification" };

export interface Research {
  id: string;
  createdAt: string;
  input: ResearchInput;
  sampling: Sampling[];
  videos: Video[];
  evidence: Evidence[];
  inspectedVideoIds: string[];
  commentSampleCount: number;
  warnings: string[];
  analysis: Analysis;
}

export interface CopyPackage {
  id: string;
  createdAt: string;
  researchId: string;
  product: Product;
  drafts: Draft[];
}

export interface Adoption {
  packageId: string;
  draftId: string;
  role: "merchant" | "creator" | "operator";
  adoptedAt: string;
}

export interface Preview {
  id: string;
  packageId: string;
  draftId: string;
  kind: "audio" | "cover";
  status: "running" | "completed" | "failed";
  createdAt: string;
  file?: string;
  durationSeconds?: number;
  error?: string;
}

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new WindyError("输入必须是一个 JSON 对象。");
  }
  return value as Record<string, unknown>;
}

export function inputText(value: unknown, field: string, max = 200): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new WindyError(field + " 应为非空文本，最长 " + max + " 个字符。");
  }
  return value.trim();
}

function inputList(value: unknown, field: string, maxItems: number, maxLength: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new WindyError(field + " 应为数组，最多 " + maxItems + " 项。");
  }
  return [...new Set(value.map((item) => inputText(item, field, maxLength)))];
}

export function researchInput(value: unknown): ResearchInput {
  const input = record(value);
  const keyword = inputText(input.keyword, "keyword", 80);
  return {
    keyword,
    relatedKeywords: inputList(input.relatedKeywords, "relatedKeywords", 2, 80).filter((term) => term !== keyword),
    links: inputList(input.links, "links", 5, 600),
  };
}

export function productInput(value: unknown): Product {
  const input = record(value);
  const facts = inputList(input.facts, "facts", 12, 350);
  if (!facts.length) throw new WindyError("至少需要一条商家已确认的商品事实。");
  return {
    sku: inputText(input.sku, "sku", 80),
    name: inputText(input.name, "name", 100),
    facts,
    assets: inputList(input.assets, "assets", 12, 200),
  };
}

export function entityId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) {
    throw new WindyError("记录 ID 格式不正确。");
  }
  return value;
}
