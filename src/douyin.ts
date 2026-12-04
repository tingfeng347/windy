import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { WindyError, type Cohort, type Video } from "./domain.js";

const exec = promisify(execFile);
type JsonObject = Record<string, unknown>;
type Run = (args: string[]) => Promise<string>;
const empty = (): JsonObject => ({});

function object(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : empty();
}

function first<T>(values: unknown[], convert: (value: unknown) => T | undefined): T | undefined {
  for (const value of values) {
    const converted = convert(value);
    if (converted !== undefined) return converted;
  }
  return undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function numeric(value: unknown): number | undefined {
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined;
}

const videoIdPattern = /^\d{1,20}$/;
function videoId(value: unknown): string | undefined {
  const id = typeof value === "string" ? value : Number.isSafeInteger(value) ? String(value) : "";
  return videoIdPattern.test(id) ? id : undefined;
}

export function parseWireJson(raw: string): unknown {
  const parse = JSON.parse as (value: string, reviver: (key: string, value: unknown, context?: { source?: string }) => unknown) => unknown;
  return parse(raw, (_key, value, context) =>
    typeof value === "number" && !Number.isSafeInteger(value) && context?.source && /^-?\d+$/.test(context.source)
      ? context.source : value);
}

const cliError = (msg: string, code = "douyin_error") => new WindyError(msg, code, 502);

function problem(code: string, message: string): WindyError {
  const combined = code + " " + message;
  if (/unknown command\s+["']search["']/i.test(combined)) {
    return cliError("当前抖音 CLI 没有关键词搜索命令。请检查 windy doctor，或提供指定作品链接。", "douyin_search_unsupported");
  }
  if (/AUTH_REQUIRED|AUTH_REFRESH|UNAUTH|not logged|未登录|请登录|登录已|登录失效|授权|scope|access token/i.test(combined)) {
    return new WindyError("抖音 CLI 需要有效登录及读取权限。", "douyin_auth", 401);
  }
  if (/rate.limit|too.many|频率|限流/i.test(combined) || code === "429") {
    return cliError("抖音接口限流，请稍后重试。", "douyin_rate_limit");
  }
  if (/timeout|timed out|超时/i.test(combined)) return cliError("抖音只读查询超时。", "douyin_timeout");
  if (/item_id not available|not found|不可用|不存在/i.test(combined)) {
    return cliError("当前作品或文稿不可用。", "douyin_unavailable");
  }
  return cliError("抖音 CLI 请求失败" + (/^[\w.-]{1,64}$/.test(code) ? "（" + code + "）" : "") + "。");
}

function unpack(raw: unknown): JsonObject[] {
  const envelope = object(raw);
  if (envelope.ok === false) {
    const error = object(envelope.error);
    throw problem(String(error.code ?? ""), str(error.message) ?? "");
  }
  if (!Object.keys(envelope).length) throw cliError("抖音 CLI 返回了空响应。", "douyin_protocol");

  const data = object(envelope.data);
  const result = object(data.result ?? envelope.result);
  const responses = Array.isArray(data.http_responses) ? data.http_responses : [];
  const httpBodies = responses.map((response) => {
    const body = object(response).body;
    if (typeof body !== "string") return object(body);
    try { return object(parseWireJson(body)); } catch { return empty(); }
  });
  const parts = [result, ...httpBodies, data, envelope]
    .flatMap((item) => [object(item.data), item])
    .filter((part) => Object.keys(part).length);
  for (const candidate of parts) {
    const base = object(candidate.BaseResp);
    const code = candidate.err_no ?? candidate.status_code ?? candidate.error_code ?? base.StatusCode;
    if (code !== undefined && code !== 0 && code !== "0") {
      throw problem(String(code), first([candidate.err_msg, candidate.message, candidate.status_msg, base.StatusMessage], str) ?? "");
    }
  }
  return parts;
}

function date(value: unknown): string | undefined {
  const time = numeric(value);
  if (time === undefined || time === 0) return undefined;
  const result = new Date(time < 1e12 ? time * 1000 : time);
  return Number.isNaN(result.valueOf()) ? undefined : result.toISOString();
}

const textLimit = (value: string, limit: number) => value.slice(0, limit);
const standardUrl = (id: string) => "https://www.douyin.com/video/" + id;

function searchVideo(row: JsonObject, cohort: Cohort): Video | undefined {
  const id = first([row.item_id, row.aweme_id, row.video_id], videoId);
  if (!id) return undefined;
  return {
    id, url: standardUrl(id),
    title: textLimit(first([row.title, row.item_title, row.desc], str) ?? "", 250),
    description: textLimit(first([row.desc, row.description], str) ?? "", 1000),
    transcript: textLimit(str(row.high_quality_text) ?? "", 9000),
    author: first([row.nickname, object(row.author).nickname], str)?.slice(0, 90),
    publishedAt: date(row.create_time),
    likes: first([object(row.statistics).digg_count, row.digg_count], numeric),
    cohorts: [cohort],
  };
}

function detailsVideo(row: JsonObject, id: string): Video {
  const data = object(row.ItemInfo ?? row);
  const base = object(data.BaseInfo);
  const stats = object(data.StatisticsInfo);
  return {
    id, url: standardUrl(id),
    title: textLimit(first([base.ItemTitle, data.title, base.Desc], str) ?? "", 250),
    description: textLimit(first([base.Desc, data.desc, data.description], str) ?? "", 1000),
    transcript: textLimit(first([data.high_quality_text, base.high_quality_text], str) ?? "", 9000),
    author: first([object(data.AuthorInfo).NickName, object(data.author).nickname], str)?.slice(0, 90),
    publishedAt: date(base.CreateTime ?? data.create_time),
    likes: first([stats.DiggCountI64, stats.DiggCount, object(data.statistics).digg_count], numeric),
    cohorts: [],
  };
}

export function mergeVideo(left: Video, right: Video): Video {
  return {
    ...left,
    title: right.title || left.title,
    description: right.description || left.description,
    transcript: right.transcript || left.transcript,
    author: right.author ?? left.author,
    publishedAt: right.publishedAt ?? left.publishedAt,
    likes: right.likes ?? left.likes,
    cohorts: [...new Set([...left.cohorts, ...right.cohorts])],
  };
}

export interface Douyin {
  search(keyword: string, cohort: Exclude<Cohort, "provided">): Promise<Video[]>;
  details(id: string): Promise<Video>;
  transcript(id: string): Promise<string>;
  comments(id: string): Promise<string[]>;
  resolve(input: string): Promise<string>;
}

export class DouyinCli implements Douyin {
  constructor(private readonly run: Run = runDouyin) {}

  private async call(args: string[]): Promise<JsonObject[]> {
    let raw: string;
    try {
      raw = await this.run(args);
    } catch (err) {
      const failure = object(err);
      if (failure.code === "ENOENT") throw cliError("找不到 douyin-open-cli。", "douyin_missing");
      if (failure.killed || failure.code === "ETIMEDOUT") throw cliError("抖音只读查询超时或超出输出上限。", "douyin_timeout");
      if (typeof failure.stdout !== "string" || !failure.stdout.trim()) throw cliError("抖音 CLI 进程无法完成请求。");
      try {
        unpack(parseWireJson(failure.stdout));
      } catch (error) {
        if (error instanceof WindyError) throw error;
      }
      throw cliError("抖音 CLI 进程报告请求失败。");
    }
    try {
      return unpack(parseWireJson(raw));
    } catch (error) {
      if (error instanceof WindyError) throw error;
      throw cliError("抖音 CLI 的输出不是可解析的业务 JSON。", "douyin_protocol");
    }
  }

  async search(keyword: string, cohort: Exclude<Cohort, "provided">): Promise<Video[]> {
    const parts = await this.call(["search", "video", "--keyword", keyword, "--count", "10", "--sort-type", cohort === "engaged" ? "1" : "2", "--publish-time", "7"]);
    const rows = parts.find((part) => Array.isArray(part.video_list))?.video_list as unknown[] | undefined;
    if (!rows) throw cliError("抖音搜索响应缺少 video_list。", "douyin_protocol");
    return rows.slice(0, 10).flatMap((row) => {
      const video = searchVideo(object(row), cohort);
      return video ? [video] : [];
    });
  }

  async details(id: string): Promise<Video> {
    const parts = await this.call(["video", "get", "--video-id", id]);
    for (const part of parts) {
      const info = object(object(part.VideoInfo ?? part.video_info)[id]);
      if (Object.keys(info).length) return detailsVideo(info, id);
    }
    if (parts.some((part) => part.NotExistVideos !== undefined || part.VideoInfo !== undefined)) {
      throw cliError("当前作品详情不可用。", "douyin_unavailable");
    }
    throw cliError("抖音作品详情的响应格式有变化。", "douyin_protocol");
  }

  async transcript(id: string): Promise<string> {
    try {
      const parts = await this.call(["video", "text", "--video-id", id]);
      return textLimit(first(parts.map((part) => part.high_quality_text), str) ?? "", 9000);
    } catch (error) {
      if (error instanceof WindyError && error.code === "douyin_unavailable") return "";
      throw error;
    }
  }

  async comments(id: string): Promise<string[]> {
    const parts = await this.call(["comment", "list", "--video-id", id, "--page-size", "20", "--page-token", "0"]);
    const rows = parts.find((part) => Array.isArray(part.comments))?.comments as unknown[] | undefined;
    if (!rows) throw cliError("抖音评论响应缺少 comments。", "douyin_protocol");
    return rows.slice(0, 20).flatMap((row) => {
      const text = str(object(row).text);
      return text ? [textLimit(text, 320)] : [];
    });
  }

  async resolve(input: string): Promise<string> {
    if (videoIdPattern.test(input)) return input;
    const candidate = input.match(/https:\/\/[^\s，。]+/)?.[0];
    if (!candidate) throw new WindyError("请提供抖音作品链接或作品 ID。");
    let url = new URL(candidate);
    for (let hops = 0; hops < 4; hops++) {
      if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !["www.douyin.com", "v.douyin.com", "douyin.com", "m.douyin.com"].includes(url.hostname)) {
        throw new WindyError("仅支持抖音官方作品链接。");
      }
      const id = url.pathname.match(/\/(?:video|note)\/(\d{1,20})(?:\/|$)/)?.[1] ?? url.searchParams.get("modal_id");
      if (id && videoIdPattern.test(id)) return id;
      if (url.hostname !== "v.douyin.com") break;
      let response: Response;
      try {
        response = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(6000) });
      } catch {
        throw cliError("抖音短链接暂时无法解析。", "douyin_link_resolution");
      }
      const next = response.headers.get("location");
      if (!next) break;
      url = new URL(next, url);
    }
    throw new WindyError("链接未指向可识别的抖音作品。");
  }
}

const localCli = fileURLToPath(new URL("../../.tools/douyin-open-cli", import.meta.url));

function cliPath(): string {
  return process.env.WINDY_DOUYIN_CLI || (existsSync(localCli) ? localCli : "douyin-open-cli");
}

async function runDouyin(args: string[]): Promise<string> {
  const env = { ...process.env };
  delete env.DEEPSEEK_API_KEY;
  delete env.AI302_KEY;
  return (await exec(cliPath(), args, { timeout: 25000, maxBuffer: 8 * 1024 * 1024, encoding: "utf8", env })).stdout;
}

export async function douyinDoctor(): Promise<{
  installed: boolean; version?: string; keywordSearch?: boolean; authorization?: boolean; error?: string;
}> {
  let version: string;
  try { version = (await runDouyin(["--version"])).trim(); } catch { return { installed: false, error: "无法运行 douyin-open-cli --version。" }; }
  const help = await runDouyin(["search", "video", "--help"]).catch(() => "");
  const keywordSearch = help.includes("--keyword") && help.includes("--sort-type");
  try {
    const response = object(parseWireJson(await runDouyin(["auth", "status"])));
    const data = object(response.data);
    return { installed: true, version, keywordSearch, authorization: data.logged_in === true || response.logged_in === true };
  } catch {
    return { installed: true, version, keywordSearch, error: "无法读取抖音授权状态。" };
  }
}
