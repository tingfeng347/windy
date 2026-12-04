import type { Adoption, CopyPackage, Evidence, Preview, Research } from "./domain.js";

const kindName: Record<Evidence["kind"], string> = {
  transcript: "文稿", description: "标题与简介", comment: "评论",
};

function text(value: string): string {
  return value.replace(/[\\\x60*_{}\[\]<>#|]/g, "\\$&");
}

function heading(value: string): string { return text(value.replace(/[\r\n]+/g, " ")); }

function groupReport(research: Research): string[] {
  const engaged = research.videos.filter((video) => video.cohorts.includes("engaged") && !video.cohorts.includes("recent"));
  const recent = research.videos.filter((video) => video.cohorts.includes("recent") && !video.cohorts.includes("engaged"));
  const overlap = research.videos.filter((video) => video.cohorts.includes("engaged") && video.cohorts.includes("recent"));
  return [
    "采集时间 " + research.createdAt,
    "",
    "共 " + research.videos.length + " 条独立作品，高互动组独有 " + engaged.length + " 条，近期组独有 " +
      recent.length + " 条，重叠 " + overlap.length + " 条。",
    "有文稿 " + research.videos.filter((video) => video.transcript).length + " 条，已补查 " +
      research.inspectedVideoIds.length + " 条作品，抽样评论 " + research.commentSampleCount + " 条。",
    "",
    ...research.sampling.map((sample) =>
      "- " + heading(sample.keyword) + " / " + (sample.sort === "engaged" ? "点赞优先" : "最新发布") +
        " / 最近 " + sample.days + " 天 / " + sample.collected + " 条"),
    ...research.warnings.map((warning) => "- " + text(warning)),
  ];
}

function evidenceList(research: Research, ids?: Set<string>): string[] {
  const videos = new Map(research.videos.map((video) => [video.id, video]));
  return research.evidence.filter((item) => !ids || ids.has(item.id)).flatMap((item) => {
    const video = videos.get(item.videoId);
    if (!video) return [];
    const excerpt = heading(item.excerpt.length > 900 ? item.excerpt.slice(0, 900) + "…" : item.excerpt);
    return ["- **" + item.id + "** · " + kindName[item.kind] + " · " + excerpt + " [" + heading(video.title || video.id) + "](" + video.url + ")"];
  });
}

export function exportResearch(research: Research): string {
  const lookup = new Map(research.evidence.map((item) => [item.id, item]));
  const references = (ids: string[]): string => {
    const videos = new Set(ids.map((id) => lookup.get(id)?.videoId).filter(Boolean));
    return "（" + videos.size + " 条作品，" + ids.join("、") + "）";
  };
  return [
    "# " + heading(research.input.keyword) + " · 抖音赛道研究", "",
    "## 采样范围", "", ...groupReport(research), "",
    "## 内容特点", "", text(research.analysis.summary), "",
    ...research.analysis.patterns.map((pattern) =>
      "- **" + heading(pattern.title) + "** · " + kindName[pattern.kind] + " · " + heading(pattern.observation) + references(pattern.evidenceIds)),
    "", "## 购买疑问", "",
    ...research.analysis.questions.map((question) =>
      "- " + heading(question.question) + references(question.evidenceIds)),
    "", "## 证据索引", "", ...evidenceList(research), "",
  ].join("\n");
}

export function exportPackage(pack: CopyPackage, research: Research, adoption?: Adoption, previews: Preview[] = []): string {
  const cited = new Set(pack.drafts.flatMap((draft) => draft.evidenceIds));
  return [
    "# " + heading(pack.product.name) + " · 周更文案包", "",
    "SKU " + heading(pack.product.sku) + " · 赛道 " + heading(research.input.keyword) + " · " + pack.createdAt,
    ...(adoption ? ["已采用 " + adoption.draftId + " · " + adoption.adoptedAt] : []),
    "", "## 商品事实", "",
    ...pack.product.facts.map((fact, index) => "- **F" + (index + 1) + "** · " + heading(fact)),
    "",
    ...pack.drafts.flatMap((draft, index) => [
      "## " + (index + 1) + ". " + heading(draft.title), "",
      "**角度** " + heading(draft.angle) + " · **" + (draft.status === "ready" ? "可排期" : "待验证") + "**",
      "", "**发布简介**", "", text(draft.description),
      "", "**口播**", "", text(draft.script),
      "", "**镜头**", "", ...draft.shots.map((shot) => "- " + heading(shot)),
      "", "**商品卡承接** " + heading(draft.productCardHint),
      "", "**引用** " + [...draft.evidenceIds, ...draft.factIds].join("、"),
      ...draft.checks.map((check) => "- 待核对 · " + heading(check)),
      ...previews.filter((preview) => preview.draftId === draft.id && preview.status === "completed")
        .map((preview) => "- 已生成" + (preview.kind === "cover" ? "封面预览" : "口播试听" +
          (preview.durationSeconds ? "（" + preview.durationSeconds + " 秒）" : ""))),
      "",
    ]),
    "## 赛道证据", "", ...evidenceList(research, cited), "",
  ].join("\n");
}
