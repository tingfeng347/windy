import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { entityId, WindyError, type Preview } from "./domain.js";
import type { Store } from "./db.js";

const exec = promisify(execFile);
export const imageLimit = 10 * 1024 * 1024;
const providerHost = "https://api.302.ai";

async function bytes(response: Response, limit: number): Promise<Buffer> {
  if (!response.body) throw new WindyError("媒体接口返回空文件。", "media_response", 502);
  const reader = response.body.getReader();
  const parts: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.length;
      if (total > limit) {
        await reader.cancel();
        throw new WindyError("媒体接口返回的文件超出大小上限。", "media_response", 502);
      }
      parts.push(Buffer.from(chunk.value));
    }
  } finally {
    reader.releaseLock();
  }
  if (!total) throw new WindyError("媒体接口返回空文件。", "media_response", 502);
  return Buffer.concat(parts, total);
}

export interface MediaProvider {
  available(): boolean;
  voice(script: string): Promise<Buffer>;
  cutout(image: Buffer): Promise<Buffer>;
}

export class Provider302 implements MediaProvider {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  available(): boolean { return Boolean(process.env.AI302_KEY?.trim()); }

  private async request(path: string, body: BodyInit, contentType?: string): Promise<Response> {
    const key = process.env.AI302_KEY?.trim();
    if (!key) throw new WindyError("缺少 AI302_KEY。", "media_unconfigured", 503);
    const headers: Record<string, string> = { Authorization: "Bearer " + key };
    if (contentType) headers["Content-Type"] = contentType;
    try {
      const response = await this.fetcher(providerHost + path, {
        method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new WindyError("302.AI 返回 HTTP " + response.status + "。", "media_provider", 502);
      }
      return response;
    } catch (error) {
      if (error instanceof WindyError) throw error;
      throw new WindyError("302.AI 请求未确认，请检查服务记录后再重试。", "media_provider", 502);
    }
  }

  async voice(script: string): Promise<Buffer> {
    const response = await this.request("/v1/audio/speech", JSON.stringify({
      model: "gpt-4o-mini-tts", input: script, voice: "alloy", response_format: "mp3",
    }), "application/json");
    const type = response.headers.get("content-type") ?? "";
    if (!/^(audio\/|application\/octet-stream)/i.test(type)) {
      await response.body?.cancel();
      throw new WindyError("302.AI 试听接口未返回音频。", "media_response", 502);
    }
    return bytes(response, imageLimit);
  }

  async cutout(image: Buffer): Promise<Buffer> {
    const form = new FormData();
    form.set("image_file", new Blob([Uint8Array.from(image)], { type: "image/png" }), "product.png");
    for (const [key, value] of Object.entries({ format: "png", channels: "rgba", size: "medium", crop: "false", despill: "false" })) {
      form.set(key, value);
    }
    const response = await this.request("/photoroom/v1/segment?response_format=url", form);
    let url: URL;
    try {
      const result = JSON.parse((await bytes(response, 64 * 1024)).toString("utf8")) as { url?: string };
      url = new URL(result.url ?? "");
    } catch {
      throw new WindyError("302.AI 抠图接口未返回可用结果地址。", "media_response", 502);
    }
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !["file.302.ai", "file.302ai.cn"].includes(url.hostname)) {
      throw new WindyError("302.AI 抠图结果地址不在官方文件域名内。", "media_response", 502);
    }
    const file = await this.fetcher(url, { redirect: "error", signal: AbortSignal.timeout(20000) });
    if (!file.ok) {
      await file.body?.cancel();
      throw new WindyError("302.AI 抠图文件暂时无法下载。", "media_response", 502);
    }
    return bytes(file, imageLimit);
  }
}

export interface PreviewInput {
  audio: boolean;
  cover?: Buffer;
  retry?: boolean;
}

async function normalizeImage(buffer: Buffer): Promise<Buffer> {
  if (buffer.length > imageLimit) throw new WindyError("商品图不能超过 10 MiB。");
  const image = sharp(buffer, { limitInputPixels: 24_000_000 });
  try {
    const metadata = await image.metadata();
    if (!["png", "jpeg", "webp"].includes(metadata.format ?? "") || (metadata.pages ?? 1) !== 1) {
      throw new WindyError("商品图应为单张 PNG、JPEG 或 WebP。");
    }
    return await image.autoOrient().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  } catch (error) {
    if (error instanceof WindyError) throw error;
    throw new WindyError("无法读取商品图或图片尺寸太大。");
  }
}

async function renderCover(input: Buffer, title: string): Promise<Buffer> {
  const subject = await sharp(input, { limitInputPixels: 24_000_000 })
    .trim().resize({ width: 900, height: 1220, fit: "contain", background: "#00000000" }).png().toBuffer();
  const safe = Array.from(title.trim()).slice(0, 34).join("").replace(/[&<>]/g, (c) => (
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"
  ));
  const headline = await sharp({ text: {
    text: '<span foreground="#172320" weight="bold">' + safe + "</span>",
    font: "sans 66", width: 900, height: 360, align: "center", rgba: true,
  } }).png().toBuffer({ resolveWithObject: true });
  return sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#edf5f1" } })
    .composite([
      { input: subject, left: 90, top: 160 },
      { input: headline.data, left: Math.round((1080 - headline.info.width) / 2), top: 1480 },
    ]).png().toBuffer();
}

async function duration(file: string): Promise<number> {
  try {
    const result = await exec("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { timeout: 5000 });
    const seconds = Number(result.stdout.trim());
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("invalid duration");
    return Math.round(seconds * 100) / 100;
  } catch {
    throw new WindyError("无法测得试听时长，请检查 ffprobe 及返回音频。", "media_duration", 502);
  }
}

export class MediaService {
  constructor(
    private readonly store: Store,
    private readonly provider: MediaProvider,
    private readonly measure: (path: string) => Promise<number> = duration,
  ) {}

  async create(packageId: unknown, draftId: unknown, input: PreviewInput): Promise<Preview[]> {
    const pack = this.store.copyPackage(entityId(packageId));
    const draft = pack.drafts.find((item) => item.id === entityId(draftId));
    if (!draft) throw new WindyError("找不到指定稿件。", "not_found", 404);
    if (!input.audio && !input.cover) throw new WindyError("请选择口播试听或提供实拍商品图。");

    const cover = input.cover ? await normalizeImage(input.cover) : undefined;
    const jobs: Array<{ kind: Preview["kind"]; hashInput: Buffer | string; produce: () => Promise<Buffer> }> = [];
    if (input.audio) jobs.push({
      kind: "audio", hashInput: draft.script,
      produce: () => this.provider.voice(draft.script),
    });
    if (cover) jobs.push({
      kind: "cover", hashInput: cover,
      produce: async () => renderCover(await this.provider.cutout(cover), draft.title),
    });

    const result: Preview[] = [];
    for (const job of jobs) {
      const hash = createHash("sha256").update(JSON.stringify([pack.id, draft.id, job.kind, "v1"]));
      const id = hash.update(job.hashInput).digest("hex");
      const existing = this.store.preview(id);
      if (existing && (existing.status === "completed" || !input.retry)) {
        result.push(existing);
        continue;
      }
      if (!this.provider.available()) throw new WindyError("缺少 AI302_KEY，无法生成 302.AI 预览。", "media_unconfigured", 503);
      const pending: Preview = {
        id, packageId: pack.id, draftId: draft.id, kind: job.kind, status: "running", createdAt: new Date().toISOString(),
      };
      if (!this.store.claimPreview(pending, Boolean(input.retry))) {
        result.push(this.store.preview(id) ?? pending);
        continue;
      }
      const extension = job.kind === "audio" ? ".mp3" : ".png";
      const relative = join("assets", id + "-" + randomUUID().slice(0, 8) + extension);
      const file = join(this.store.root, relative);
      const temporary = file + ".part";
      try {
        await mkdir(join(this.store.root, "assets"), { recursive: true, mode: 0o700 });
        await writeFile(temporary, await job.produce(), { mode: 0o600 });
        const durationSeconds = job.kind === "audio" ? await this.measure(temporary) : undefined;
        await rename(temporary, file);
        const completed: Preview = { ...pending, status: "completed", file: relative };
        if (durationSeconds !== undefined) completed.durationSeconds = durationSeconds;
        if (this.store.finishPreview(completed)) {
          result.push(completed);
        } else {
          await rm(file, { force: true }).catch(() => {});
          result.push(this.store.preview(id) ?? pending);
        }
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => {});
        const failed: Preview = {
          ...pending, status: "failed",
          error: error instanceof WindyError ? error.message : "预览未生成，请检查本地媒体工具和 302.AI 服务。",
        };
        result.push(this.store.finishPreview(failed) ? failed : this.store.preview(id) ?? pending);
      }
    }
    return result;
  }

  async asset(id: unknown): Promise<{ data: Buffer; type: string }> {
    const preview = this.store.preview(entityId(id));
    if (!preview?.file || preview.status !== "completed") throw new WindyError("没有可下载的预览。", "not_found", 404);
    try {
      return { data: await readFile(join(this.store.root, preview.file)), type: preview.kind === "audio" ? "audio/mpeg" : "image/png" };
    } catch {
      throw new WindyError("本地预览文件已丢失。", "not_found", 404);
    }
  }
}
