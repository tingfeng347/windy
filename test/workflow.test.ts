import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import { Store } from "../src/db.js";
import { WindyError, type CopyPackage } from "../src/domain.js";
import { DouyinCli, parseWireJson } from "../src/douyin.js";
import { exportPackage, exportResearch } from "../src/export.js";
import { createWindyServer } from "../src/http.js";
import { MediaService, Provider302, type MediaProvider } from "../src/media.js";
import { WindyService, type Writer } from "../src/service.js";

const big = "7646231083433307447";
const second = "7646231083433307448";
const third = "7646231083433307449";
const envelope = (result: unknown) => JSON.stringify({ ok: true, data: { result } });

function douyin() {
  return new DouyinCli(async (args) => {
    const id = args[3];
    if (args[0] === "search") {
      const engaged = args.includes("1");
      return '{"ok":true,"data":{"result":{"data":{"video_list":[' +
        '{"item_id":' + big + ',"title":"租房收纳架","high_quality_text":"开头展示狭窄的台面，再放入调味瓶。"},' +
        JSON.stringify({ item_id: engaged ? second : third, title: engaged ? "厨房垂直收纳" : "租房窄台面整理" }) + "]}}}}";
    }
    if (args[1] === "get") return envelope({ VideoInfo: { [id]: { ItemInfo: {
      BaseInfo: { ItemTitle: "台面收纳", Desc: "窄台面整理 #收纳" }, StatisticsInfo: { DiggCountI64: 126 },
    } } } });
    if (args[1] === "text") return envelope({});
    if (args[1] === "list") return JSON.stringify({ ok: true, data: {
      http_responses: [{ body: { data: { comments: [{ text: "能放多宽的瓶子？" }, { text: "请问内径，手机 13900001111。" }] } } }],
    } });
    throw new Error("unexpected command " + args.join(" "));
  });
}

const writer: Writer = {
  async research(context) {
    const quote = context.evidence.find((item) => item.kind === "comment")!;
    return {
      summary: "样本显示尺寸与实际容纳量值得展示。",
      patterns: [{ kind: "comment", title: "尺寸疑问", observation: "有人追问可容纳的瓶宽。", evidenceIds: [quote.id] }],
      questions: [{ question: "可放多宽的瓶子？", evidenceIds: [quote.id] }],
    };
  },
  async copy({ research, product }) {
    return {
      drafts: Array.from({ length: 5 }, (_, index) => ({
        angle: ["尺寸展示", "日常场景", "收纳步骤"][index % 3],
        title: "窄台面安排 " + (index + 1), description: "拍摄 " + product.name,
        script: "先看看这一种放法。第 " + (index + 1) + " 种演示对象。",
        shots: ["给空台面全景", "把商品放在使用位置"],
        productCardHint: "复核商品型号后挂本款",
        evidenceIds: [research.evidence[0].id], factIds: ["F1"], checks: index === 4 ? ["核对最大承重。"] : [],
      })),
    };
  },
};

const product = { sku: "shelf-1", name: "窄款收纳架", facts: ["架面宽 20 cm"], assets: [] };

async function workspace(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "windy-test-"));
  const store = new Store(root);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  return { root, store, service: new WindyService(store, douyin(), writer) };
}

async function sampleImage(): Promise<Buffer> {
  const object = await sharp({ create: { width: 65, height: 110, channels: 4, background: "#74998dff" } }).png().toBuffer();
  return sharp({ create: { width: 140, height: 140, channels: 4, background: "#00000000" } })
    .composite([{ input: object, left: 40, top: 15 }]).png().toBuffer();
}

test("研究采样去重、缺文稿降级、不同 SKU 隔离并记录采用", async (t) => {
  const { root, service, store } = await workspace(t);
  const report = await service.research({ keyword: "租房收纳", relatedKeywords: ["厨房收纳"] });
  assert.equal(report.sampling.length, 4);
  assert.equal(report.videos.length, 3);
  assert.deepEqual(report.videos.find((video) => video.id === big)?.cohorts, ["engaged", "recent"]);
  assert.equal(report.videos.find((video) => video.id === second)?.transcript, "");
  assert.equal(report.commentSampleCount, 6);
  assert.ok(report.evidence.some((item) => item.excerpt.includes("[号码已省略]")));
  assert.match(exportResearch(report), /重叠 1 条/);
  const first = await service.generate(report.id, product);
  const next = await service.generate(report.id, { ...product, sku: "shelf-2", facts: ["架面宽 34 cm"] });
  assert.equal(first.drafts.length, 5);
  assert.deepEqual(store.copyPackage(first.id).product.facts, ["架面宽 20 cm"]);
  assert.deepEqual(store.copyPackage(next.id).product.facts, ["架面宽 34 cm"]);
  assert.throws(() => service.adopt(first.id, "draft-5", "operator"), { code: "draft_needs_verification" });
  const adoption = service.adopt(first.id, "draft-1", "operator");
  assert.deepEqual(service.adopt(first.id, "draft-1", "operator"), adoption);
  assert.match(exportPackage(first, report, adoption), /待验证/);

  const cli = await promisify(execFile)(process.execPath, ["dist/src/cli.js", "show", "package", first.id], {
    env: { ...process.env, WINDY_DATA_DIR: root },
  });
  assert.equal(JSON.parse(cli.stdout).adoption.draftId, "draft-1");
});

test("抖音未授权与坏响应明确报错，不退化成空样本", async () => {
  assert.deepEqual(parseWireJson('{"id":7646231083433307447,"likes":8}'), { id: big, likes: 8 });
  const unauthorized = new DouyinCli(async () => '{"ok":false,"error":{"code":"AUTH_REQUIRED"}}');
  await assert.rejects(unauthorized.search("收纳", "recent"), { code: "douyin_auth" });
  const invalid = new DouyinCli(async () => '{"ok":true,"data":{"unknown":[]}}');
  await assert.rejects(invalid.search("收纳", "recent"), { code: "douyin_protocol" });
  await assert.rejects(invalid.resolve("https://v.douyin.com.example.org/test"), { code: "invalid_input" });
  assert.equal(await invalid.resolve("分享 https://www.douyin.com/video/" + big + " 这里"), big);
});

test("评论结论不能引用不存在的证据", async (t) => {
  const { store } = await workspace(t);
  const service = new WindyService(store, douyin(), {
    ...writer, async research() { return { summary: "测试", patterns: [], questions: [{ question: "测试", evidenceIds: ["E900"] }] }; },
  });
  await assert.rejects(service.research({ keyword: "租房收纳" }), { code: "invalid_analysis" });
  assert.equal(store.researches().length, 0);
});

test("无样本报告可保存，空证据稿件可以交付但不能采用", async (t) => {
  const { store } = await workspace(t);
  const service = new WindyService(store, new DouyinCli(async () => envelope({ video_list: [] })), {
    async research() { assert.fail("空样本不应调用模型拆解"); },
    async copy({ research: report, product: item }) {
      const data = await writer.copy({ research: { ...report, evidence: [{ id: "E1", videoId: big, kind: "description", excerpt: "占位" }] }, product: item });
      return { drafts: data.drafts.map((draft) => ({ ...draft, evidenceIds: [] })) };
    },
  });
  const report = await service.research({ keyword: "暂无公开样本" });
  const pack = await service.generate(report.id, product);
  assert.ok(pack.drafts.every((draft) => draft.status === "needs_verification"));
  assert.throws(() => service.adopt(pack.id, "draft-1", "merchant"), { code: "draft_needs_verification" });
});

test("302 两条请求按官方契约发出，封面和试听落盘且可复用", async (t) => {
  const { service, store } = await workspace(t);
  const report = await service.research({ keyword: "租房收纳" });
  const pack = await service.generate(report.id, product);
  const image = await sampleImage();
  const oldKey = process.env.AI302_KEY;
  process.env.AI302_KEY = "test-only";
  t.after(() => { if (oldKey === undefined) delete process.env.AI302_KEY; else process.env.AI302_KEY = oldKey; });
  const calls: string[] = [];
  const provider = new Provider302(async (request, init) => {
    const url = String(request);
    calls.push(url);
    if (url.endsWith("/v1/audio/speech")) {
      const options = JSON.parse(String(init?.body));
      assert.equal(options.model, "gpt-4o-mini-tts");
      assert.equal(options.input, pack.drafts[0].script);
      return new Response("fake mp3", { headers: { "content-type": "audio/mpeg" } });
    }
    if (url.includes("/photoroom/v1/segment")) {
      const form = init?.body as FormData;
      assert.equal(form.get("channels"), "rgba");
      assert.ok(form.get("image_file") instanceof Blob);
      return Response.json({ url: "https://file.302.ai/fixture.png" });
    }
    assert.equal(url, "https://file.302.ai/fixture.png");
    assert.equal(init?.headers, undefined);
    return new Response(Uint8Array.from(image), { headers: { "content-type": "image/png" } });
  });
  const media = new MediaService(store, provider, async () => 24.8);
  const result = await media.create(pack.id, "draft-1", { audio: true, cover: image });
  assert.deepEqual(result.map((entry) => entry.status), ["completed", "completed"]);
  assert.equal(result[0].durationSeconds, 24.8);
  const cover = await media.asset(result[1].id);
  const metadata = await sharp(cover.data).metadata();
  assert.equal(metadata.width, 1080);
  assert.equal(metadata.height, 1920);
  assert.equal((await media.asset(result[0].id)).type, "audio/mpeg");
  assert.deepEqual(await media.create(pack.id, "draft-1", { audio: true, cover: image }), result);
  assert.equal(calls.length, 3);
});

test("失败的计费预览保留结果，只有显式重试才再次提交", async (t) => {
  const { service, store } = await workspace(t);
  const report = await service.research({ keyword: "厨房收纳" });
  const pack = await service.generate(report.id, product);
  let count = 0;
  const provider: MediaProvider = {
    available: () => true,
    async voice() {
      if (++count === 1) throw new WindyError("计费请求超时，未确认。", "media_provider", 502);
      return Buffer.from("audio bytes");
    },
    async cutout() { throw new Error("unexpected"); },
  };
  const media = new MediaService(store, provider, async () => 18.5);
  assert.equal((await media.create(pack.id, "draft-1", { audio: true }))[0].status, "failed");
  assert.equal((await media.create(pack.id, "draft-1", { audio: true }))[0].status, "failed");
  assert.equal(count, 1);
  assert.equal((await media.create(pack.id, "draft-1", { audio: true, retry: true }))[0].status, "completed");
  assert.equal(count, 2);
});

test("HTTP 使用同一份 SQLite 数据，拒绝异源请求并交付 Markdown", async (t) => {
  const { store, service } = await workspace(t);
  const server = createWindyServer(service, new MediaService(store, new Provider302()));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = "http://127.0.0.1:" + address.port + "/api/v1";
  assert.equal((await fetch(url + "/researches", { headers: { Origin: "https://outside.example" } })).status, 403);
  const report = await service.research({ keyword: "收纳架" });
  const create = await fetch(url + "/packages", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ researchId: report.id, product }),
  });
  assert.equal(create.status, 201);
  const pack = await create.json() as CopyPackage;
  assert.equal(store.copyPackage(pack.id).researchId, report.id);
  const markdown = await fetch(url + "/packages/" + pack.id + "/export");
  assert.match(markdown.headers.get("content-type") ?? "", /text\/markdown/);
  assert.match(await markdown.text(), /周更文案包/);
  const reject = await fetch(url + "/packages/" + pack.id + "/adoption", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ draftId: "draft-5", role: "merchant" }),
  });
  assert.equal(reject.status, 409);
});

test("同时请求同一份试听只向 302 提交一次", async (t) => {
  const { service, store } = await workspace(t);
  const report = await service.research({ keyword: "厨房收纳" });
  const pack = await service.generate(report.id, product);
  let submitted = 0;
  let start!: () => void;
  let finish!: (bytes: Buffer) => void;
  const ready = new Promise<void>((resolve) => { start = resolve; });
  const response = new Promise<Buffer>((resolve) => { finish = resolve; });
  const media = new MediaService(store, {
    available: () => true,
    async voice() { submitted++; start(); return response; },
    async cutout() { throw new Error("unexpected"); },
  }, async () => 30);
  const first = media.create(pack.id, "draft-2", { audio: true });
  await ready;
  try {
    const second = await media.create(pack.id, "draft-2", { audio: true });
    assert.equal(second[0].status, "running");
    assert.equal(submitted, 1);
  } finally {
    finish(Buffer.from("audio fixture"));
    assert.equal((await first)[0].status, "completed");
  }
});

test("CLI 移除关键词搜索时支持指定作品，并记录采样限制", async (t) => {
  const { store } = await workspace(t);
  const cli = douyin();
  let searches = 0;
  const unsupported = new DouyinCli(async () => {
    searches++;
    return '{"ok":false,"error":{"code":"INVALID_ARGUMENT","message":"unknown command \\"search\\" for \\"douyin-open-cli\\""}}';
  });
  cli.search = unsupported.search.bind(unsupported);
  const service = new WindyService(store, cli, writer);
  await assert.rejects(service.research({ keyword: "收纳" }), { code: "douyin_search_unsupported" });
  const report = await service.research({ keyword: "收纳", links: ["https://www.douyin.com/video/" + big] });
  assert.equal(searches, 2);
  assert.equal(report.sampling.length, 0);
  assert.deepEqual(report.videos[0].cohorts, ["provided"]);
  assert.match(report.warnings[0], /没有关键词搜索命令/);
});
