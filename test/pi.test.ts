import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PiWriter } from "../src/pi.js";
import type { ResearchContext } from "../src/service.js";

test("Pi 1.8.0 通过 DeepSeek 协议执行两轮业务工具，使用真实 Skill 内容", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "windy-pi-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const original = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "offline-test";
  t.after(() => { if (original === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = original; });

  const context: ResearchContext = {
    id: "fixture", createdAt: "2026-12-04T00:00:00Z",
    input: { keyword: "收纳架", relatedKeywords: [], links: [] }, sampling: [],
    videos: [{ id: "1234", url: "https://www.douyin.com/video/1234", title: "实践", description: "标题", transcript: "", cohorts: ["recent"] }],
    evidence: [{ id: "E1", kind: "description", videoId: "1234", excerpt: "视频标题" }],
    inspectedVideoIds: [], commentSampleCount: 0, warnings: [],
  };
  const valid = {
    summary: "源于一次取样。",
    patterns: [{ kind: "comment", title: "尺寸", observation: "评论问宽度。", evidenceIds: ["E2"] }],
    questions: [{ question: "宽度是多少？", evidenceIds: ["E2"] }],
  };
  let calls = 0;
  const fetchMock = t.mock.method(globalThis, "fetch", async (source: URL | Request | string, options?: RequestInit) => {
    const url = source instanceof Request ? source.url : String(source);
    assert.match(url, /^https:\/\/api\.deepseek\.com\/(?:v1\/)?chat\/completions$/);
    const body = JSON.parse(typeof options?.body === "string" ? options.body : await (source as Request).clone().text());
    assert.equal(body.model, "deepseek-flash");
    assert.deepEqual(body.tools.map((tool: { function: { name: string } }) => tool.function.name).sort(), [
      "inspect_sample_video", "submit_research",
    ]);
    const messages = JSON.stringify(body.messages);
    assert.match(messages, /内容拆解/);

    const step = ++calls;
    if (step === 2) assert.match(messages, /评论里的宽度问题/);
    if (step === 3) assert.match(messages, /accepted/);

    const tool = step === 1 ? { name: "inspect_sample_video", input: { videoId: "1234" } }
      : step === 2 ? { name: "submit_research", input: valid } : undefined;
    const delta = tool ? {
      role: "assistant", tool_calls: [{
        index: 0, id: "call_" + step, type: "function", function: { name: tool.name, arguments: JSON.stringify(tool.input) },
      }],
    } : { role: "assistant", content: "已提交" };
    const chunk = {
      id: "mock_" + step, created: 1, model: body.model, object: "chat.completion.chunk",
      choices: [{ index: 0, delta, finish_reason: tool ? "tool_calls" : "stop" }],
    };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
      headers: { "content-type": "text/event-stream" },
    });
  });

  const result = await new PiWriter(dir).research(context, async (id) => {
    assert.equal(id, "1234");
    const evidence = { id: "E2", kind: "comment" as const, videoId: id, excerpt: "评论里的宽度问题" };
    context.evidence.push(evidence);
    return [evidence];
  });
  assert.deepEqual(result, valid);
  assert.equal(fetchMock.mock.callCount(), 3);
});
