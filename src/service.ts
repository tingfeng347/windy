import { randomUUID } from "node:crypto";
import {
  entityId, productInput, researchInput, WindyError,
  type Adoption, type Analysis, type CopyPackage, type Draft, type DraftContent, type Evidence, type Research, type Video,
} from "./domain.js";
import { mergeVideo, type Douyin } from "./douyin.js";
import type { Store } from "./db.js";

export type ResearchContext = Omit<Research, "analysis">;
export interface Writer {
  research(context: ResearchContext, inspect: (id: string) => Promise<Evidence[]>): Promise<Analysis>;
  copy(context: { research: Research; product: CopyPackage["product"] }): Promise<{ drafts: DraftContent[] }>;
}

export function validateAnalysis(value: Analysis, evidence: Evidence[]): void {
  const sources = new Map(evidence.map((item) => [item.id, item.kind]));
  for (const pattern of value.patterns) {
    if (pattern.evidenceIds.some((id) => sources.get(id) !== pattern.kind)) {
      throw new WindyError("拆解结论引用了不存在或类别不匹配的证据。", "invalid_analysis", 422);
    }
  }
  for (const question of value.questions) {
    if (question.evidenceIds.some((id) => sources.get(id) !== "comment")) {
      throw new WindyError("购买疑问需要引用已有评论证据。", "invalid_analysis", 422);
    }
  }
}

function canonical(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]/gu, "");
}

export function validateDrafts(value: DraftContent[], research: Research, product: CopyPackage["product"]): Draft[] {
  const evidenceIds = new Set(research.evidence.map((item) => item.id));
  const factIds = new Set(product.facts.map((_, index) => "F" + (index + 1)));
  const angles = new Set(value.map((draft) => canonical(draft.angle)));
  if (value.length !== 5 || angles.size < 3 || angles.has("") ||
    new Set(value.map((draft) => canonical(draft.script))).size !== 5 ||
    value.some((draft) => !draft.title.trim() || !draft.description.trim() || !draft.script.trim())) {
    throw new WindyError("文案包需要五条不同成稿，并覆盖至少三种角度。", "invalid_copy", 422);
  }
  return value.map((draft, index) => {
    if (draft.evidenceIds.some((id) => !evidenceIds.has(id)) || draft.factIds.some((id) => !factIds.has(id))) {
      throw new WindyError("稿件引用了不存在的证据或商品事实。", "invalid_copy", 422);
    }
    const checks = [...new Set(draft.checks.map((check) => check.trim()).filter(Boolean))];
    if (!draft.evidenceIds.length) checks.push("补充可追溯的赛道作品、文稿或评论证据。");
    if (!draft.factIds.length) checks.push("由商家核对稿件使用的商品事实。");
    return {
      ...draft,
      id: "draft-" + (index + 1),
      evidenceIds: [...new Set(draft.evidenceIds)],
      factIds: [...new Set(draft.factIds)],
      checks,
      status: checks.length ? "needs_verification" : "ready",
    };
  });
}

function redact(text: string): string {
  return text.replace(/\b1[3-9]\d{9}\b/g, "[号码已省略]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[邮箱已省略]")
    .replace(/[\u0000-\u001f]+/g, " ").trim();
}

function descriptionOf(video: Video): string {
  return [...new Set([video.title, video.description].filter(Boolean))].join(" ｜ ");
}

function transcriptExcerpts(text: string): string[] {
  if (text.length < 1350) return [text];
  const middle = Math.floor(text.length / 2);
  return [text.slice(0, 620), text.slice(middle - 240, middle + 240), text.slice(-520)];
}

function errorText(error: unknown): string {
  if (!(error instanceof WindyError)) throw error;
  return error.message;
}

export class WindyService {
  constructor(readonly store: Store, private readonly douyin: Douyin, private readonly writer: Writer) {}

  async research(value: unknown): Promise<Research> {
    const input = researchInput(value);
    const report: ResearchContext = {
      id: randomUUID(), createdAt: new Date().toISOString(), input, sampling: [], videos: [],
      evidence: [], inspectedVideoIds: [], commentSampleCount: 0, warnings: [],
    };
    const candidates = new Map<string, Video>();
    const active = new Map<string, Promise<Evidence[]>>();
    const add = (video: Video) => candidates.set(video.id, mergeVideo(candidates.get(video.id) ?? video, video));
    const addEvidence = (id: string, kind: Evidence["kind"], excerpt: string): void => {
      const cleaned = redact(excerpt);
      if (!cleaned || report.evidence.some((item) => item.videoId === id && item.kind === kind && item.excerpt === cleaned)) return;
      report.evidence.push({ id: "E" + (report.evidence.length + 1), videoId: id, kind, excerpt: cleaned });
    };

    const searches = [input.keyword, ...input.relatedKeywords];
    let firstFailure: WindyError | undefined;
    sampling: for (const keyword of searches) {
      for (const sort of ["engaged", "recent"] as const) {
        try {
          const videos = await this.douyin.search(keyword, sort);
          videos.forEach(add);
          report.sampling.push({ keyword, sort, days: 7, collected: videos.length });
        } catch (error) {
          if (!(error instanceof WindyError) || error.code === "douyin_auth" || error.code === "douyin_missing") throw error;
          firstFailure ??= error;
          report.warnings.push(keyword + " / " + sort + "：" + errorText(error));
          if (error.code === "douyin_search_unsupported") break sampling;
        }
      }
    }
    for (const link of input.links) {
      try {
        const id = await this.douyin.resolve(link);
        const video = await this.douyin.details(id);
        add({ ...video, cohorts: ["provided"] });
      } catch (error) {
        report.warnings.push("指定作品未采集：" + errorText(error));
      }
    }
    if (report.sampling.length === 0 && candidates.size === 0 && firstFailure) throw firstFailure;

    for (const video of candidates.values()) addEvidence(video.id, "description", descriptionOf(video));
    report.videos = [...candidates.values()];

    const inspect = async (id: string): Promise<Evidence[]> => {
      const original = candidates.get(id);
      if (!original) throw new WindyError("作品 ID 不在本次赛道样本中。");
      const inFlight = active.get(id);
      if (inFlight) return inFlight;
      if (active.size >= 6) throw new WindyError("本次最多补查 6 条代表作品。");
      const work = (async () => {
        report.inspectedVideoIds.push(id);
        let video = original;
        try {
          video = mergeVideo(video, await this.douyin.details(id));
          addEvidence(id, "description", descriptionOf(video));
        } catch (error) {
          report.warnings.push("作品 " + id + " 详情：" + errorText(error));
        }
        try {
          if (!video.transcript) video = { ...video, transcript: await this.douyin.transcript(id) };
          for (const excerpt of transcriptExcerpts(video.transcript)) addEvidence(id, "transcript", excerpt);
        } catch (error) {
          report.warnings.push("作品 " + id + " 文稿：" + errorText(error));
        }
        try {
          const comments = await this.douyin.comments(id);
          report.commentSampleCount += comments.length;
          for (const comment of comments) addEvidence(id, "comment", comment);
        } catch (error) {
          report.warnings.push("作品 " + id + " 评论：" + errorText(error));
        }
        candidates.set(id, video);
        report.videos = [...candidates.values()];
        return report.evidence.filter((item) => item.videoId === id);
      })();
      active.set(id, work);
      return work;
    };

    const exclusive = (cohort: Video["cohorts"][number]) =>
      report.videos.find((video) => video.cohorts.includes(cohort) && !video.cohorts.includes(cohort === "engaged" ? "recent" : "engaged"));
    const starter = new Set([
      ...report.videos.filter((video) => video.cohorts.includes("provided")).slice(0, 2),
      exclusive("engaged"), exclusive("recent"),
    ].filter((video): video is Video => Boolean(video)));
    for (const video of report.videos) {
      if (starter.size >= 3) break;
      starter.add(video);
    }
    for (const video of starter) await inspect(video.id);

    if (!report.videos.length) report.warnings.push("当前关键词在所选时间窗内没有可用视频。");
    if (!report.videos.some((video) => video.cohorts.includes("engaged") && !video.cohorts.includes("recent")) ||
      !report.videos.some((video) => video.cohorts.includes("recent") && !video.cohorts.includes("engaged"))) {
      report.warnings.push("高互动组或近期组缺少独有样本，无法作独立组间对照。");
    }
    const analysis = report.evidence.length
      ? await this.writer.research(report, inspect)
      : { summary: "当前没有可分析的样本证据。", patterns: [], questions: [] };
    validateAnalysis(analysis, report.evidence);
    const result: Research = { ...report, analysis };
    this.store.saveResearch(result);
    return result;
  }

  async generate(researchId: unknown, value: unknown): Promise<CopyPackage> {
    const research = this.store.research(entityId(researchId));
    const product = productInput(value);
    const result = await this.writer.copy({ research, product });
    const drafts = validateDrafts(result.drafts, research, product);
    const valueToSave = { id: randomUUID(), createdAt: new Date().toISOString(), researchId: research.id, product, drafts };
    this.store.savePackage(valueToSave);
    return valueToSave;
  }

  adopt(packageId: unknown, draftId: unknown, role: unknown): Adoption {
    const pack = this.store.copyPackage(entityId(packageId));
    const id = entityId(draftId);
    const draft = pack.drafts.find((item) => item.id === id);
    if (!draft) throw new WindyError("找不到指定稿件。", "not_found", 404);
    if (draft.status !== "ready") throw new WindyError("待验证稿件无法记为采用。", "draft_needs_verification", 409);
    if (role !== "merchant" && role !== "creator" && role !== "operator") {
      throw new WindyError("采用角色应为 merchant、creator 或 operator。");
    }
    const old = this.store.adoption(pack.id);
    if (old?.draftId === id && old.role === role) return old;
    const value: Adoption = { packageId: pack.id, draftId: id, role, adoptedAt: new Date().toISOString() };
    this.store.saveAdoption(value);
    return value;
  }
}
