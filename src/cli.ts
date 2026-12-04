#!/usr/bin/env node
import { existsSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Store } from "./db.js";
import { entityId, WindyError } from "./domain.js";
import { DouyinCli, douyinDoctor } from "./douyin.js";
import { exportPackage, exportResearch } from "./export.js";
import { createWindyServer } from "./http.js";
import { imageLimit, MediaService, Provider302 } from "./media.js";
import { PiWriter } from "./pi.js";
import { WindyService } from "./service.js";

const project = fileURLToPath(new URL("../..", import.meta.url));
const help = [
  "Windy · 抖音电商赛道研究与周更文案",
  "",
  "  windy doctor",
  "  windy research <关键词> [--related <关键词>]... [--link <作品链接>]...",
  "  windy generate <研究ID> --product <商品JSON>",
  "  windy history",
  "  windy show <research|package> <ID>",
  "  windy export <research|package> <ID> [--out <Markdown路径>]",
  "  windy preview <文案包ID> <稿件ID> [--audio] [--cover <商品图>] [--retry]",
  "  windy adopt <文案包ID> <稿件ID> --role <merchant|creator|operator>",
  "  windy serve [--port <端口>]",
  "",
  "环境变量 WINDY_DATA_DIR、WINDY_DOUYIN_CLI、DEEPSEEK_API_KEY、AI302_KEY。",
].join("\n");

function output(value: unknown): void { process.stdout.write(JSON.stringify(value, null, 2) + "\n"); }

function usage(): never { throw new WindyError("参数不正确。可用 windy --help 查看命令。"); }

async function localFile(file: string, limit: number): Promise<Buffer> {
  try {
    const metadata = await stat(file);
    if (!metadata.isFile() || metadata.size > limit) throw new WindyError("文件类型或大小不符合要求。");
    const data = await readFile(file);
    if (data.length > limit) throw new WindyError("文件尺寸超过上限。");
    return data;
  } catch (error) {
    if (error instanceof WindyError) throw error;
    throw new WindyError("无法读取文件 " + file + "。");
  }
}

async function productFile(file: string): Promise<unknown> {
  const content = await localFile(file, 128 * 1024);
  try { return JSON.parse(content.toString("utf8")); } catch { throw new WindyError("商品文件不是有效 JSON。"); }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help" || command === "help" || args.includes("--help")) {
    process.stdout.write(help + "\n");
    return;
  }
  if (command === "doctor") {
    if (args.length) usage();
    output({
      node: process.versions.node,
      douyin: await douyinDoctor(),
      skills: ["windy-track-sampling", "windy-content-analysis", "windy-weekly-copy", "302ai-cli"]
        .filter((name) => existsSync(join(project, ".agents", "skills", name, "SKILL.md"))),
      cli302Installed: existsSync(join(project, ".venv-302ai", "bin", "302ai")),
      deepseekConfigured: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
      ai302Configured: Boolean(process.env.AI302_KEY?.trim()),
    });
    return;
  }

  const dataDir = resolve(process.env.WINDY_DATA_DIR || join(project, ".windy"));
  const store = new Store(dataDir);
  const service = new WindyService(store, new DouyinCli(), new PiWriter(join(dataDir, "pi")));
  const media = new MediaService(store, new Provider302());
  try {
    switch (command) {
      case "research": {
        const parsed = parseArgs({
          args, allowPositionals: true,
          options: { related: { type: "string", multiple: true }, link: { type: "string", multiple: true } },
        });
        if (parsed.positionals.length !== 1) usage();
        const value = await service.research({
          keyword: parsed.positionals[0], relatedKeywords: parsed.values.related, links: parsed.values.link,
        });
        output(value);
        break;
      }
      case "generate": {
        const parsed = parseArgs({ args, allowPositionals: true, options: { product: { type: "string" } } });
        if (parsed.positionals.length !== 1 || !parsed.values.product) usage();
        output(await service.generate(parsed.positionals[0], await productFile(parsed.values.product)));
        break;
      }
      case "history":
        if (args.length) usage();
        output({
          researches: store.researches().map((value) => ({ id: value.id, keyword: value.input.keyword, createdAt: value.createdAt })),
          packages: store.packages().map((value) => ({
            id: value.id, sku: value.product.sku, createdAt: value.createdAt, adoption: store.adoption(value.id) ?? null,
          })),
        });
        break;
      case "show":
      case "export": {
        const parsed = parseArgs({ args, allowPositionals: true, options: { out: { type: "string" } } });
        if (command === "show" && parsed.values.out) usage();
        const [kind, rawId] = parsed.positionals;
        if (parsed.positionals.length !== 2 || (kind !== "research" && kind !== "package")) usage();
        const id = entityId(rawId);
        let markdown: string;
        if (kind === "research") {
          const value = store.research(id);
          if (command === "show") { output(value); break; }
          markdown = exportResearch(value);
        } else {
          const value = store.copyPackage(id);
          const adoption = store.adoption(id);
          const previews = store.previews(id);
          if (command === "show") { output({ ...value, adoption: adoption ?? null, previews }); break; }
          markdown = exportPackage(value, store.research(value.researchId), adoption, previews);
        }
        if (parsed.values.out) {
          await writeFile(parsed.values.out, markdown, { flag: "wx", mode: 0o600 }).catch((error: NodeJS.ErrnoException) => {
            throw new WindyError(error.code === "EEXIST" ? "导出文件已存在，请使用新路径。" : "无法写入导出文件。");
          });
          output({ file: resolve(parsed.values.out) });
        } else {
          process.stdout.write(markdown);
        }
        break;
      }
      case "adopt": {
        const parsed = parseArgs({ args, allowPositionals: true, options: { role: { type: "string" } } });
        if (parsed.positionals.length !== 2 || !parsed.values.role) usage();
        output(service.adopt(parsed.positionals[0], parsed.positionals[1], parsed.values.role));
        break;
      }
      case "preview": {
        const parsed = parseArgs({
          args, allowPositionals: true, options: {
            audio: { type: "boolean" }, cover: { type: "string" }, retry: { type: "boolean" },
          },
        });
        if (parsed.positionals.length !== 2 || (!parsed.values.audio && !parsed.values.cover)) usage();
        const result = await media.create(parsed.positionals[0], parsed.positionals[1], {
          audio: parsed.values.audio ?? false, retry: parsed.values.retry,
          cover: parsed.values.cover ? await localFile(parsed.values.cover, imageLimit) : undefined,
        });
        output(result.map((preview) => ({ ...preview, file: preview.file ? join(dataDir, preview.file) : undefined })));
        if (result.some((preview) => preview.status === "failed")) process.exitCode = 1;
        break;
      }
      case "serve": {
        const { values } = parseArgs({ args, options: { port: { type: "string" } } });
        const port = Number(values.port ?? 8765);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) usage();
        const server = createWindyServer(service, media);
        const stop = () => server.close();
        try {
          await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.once("close", resolve);
            server.listen(port, "127.0.0.1", () => output({ listening: "http://127.0.0.1:" + port }));
            process.once("SIGINT", stop);
            process.once("SIGTERM", stop);
          });
        } finally {
          process.off("SIGINT", stop);
          process.off("SIGTERM", stop);
        }
        break;
      }
      default: usage();
    }
  } finally {
    store.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof WindyError ? error.message :
    typeof error === "object" && error && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS")
      ? "参数不正确。可用 windy --help 查看命令。"
      : "Windy 无法完成请求，请检查本地配置和所需依赖。";
  process.stderr.write(message + "\n");
  process.exitCode = 1;
});
