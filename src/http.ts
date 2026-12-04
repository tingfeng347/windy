import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { entityId, record, WindyError } from "./domain.js";
import { exportPackage, exportResearch } from "./export.js";
import { imageLimit, type MediaService } from "./media.js";
import type { WindyService } from "./service.js";

const base = "/api/v1";
const jsonType = "application/json; charset=utf-8";

function json(response: ServerResponse, value: unknown, status = 200): void {
  response.writeHead(status, { "content-type": jsonType });
  response.end(JSON.stringify(value) + "\n");
}

function file(response: ServerResponse, value: string | Buffer, type: string, name: string): void {
  response.writeHead(200, {
    "content-type": type,
    "content-disposition": 'attachment; filename="' + name + '"',
    "x-content-type-options": "nosniff",
  });
  response.end(value);
}

async function body(request: IncomingMessage, limit = 128 * 1024): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    request.resume();
    throw new WindyError("请求体须使用 application/json。", "unsupported_media", 415);
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    length += buffer.length;
    if (length > limit) {
      request.resume();
      throw new WindyError("请求体超过大小上限。", "payload_too_large", 413);
    }
    chunks.push(buffer);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {
    throw new WindyError("请求体不是有效 JSON。");
  }
}

function optionalBoolean(value: unknown, label: string): boolean {
  if (value !== undefined && typeof value !== "boolean") throw new WindyError(label + " 必须为布尔值。");
  return value === true;
}

function coverImage(value: unknown): Buffer | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value || value.length > Math.ceil(imageLimit / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new WindyError("coverBase64 须为有效的商品图片 Base64。");
  }
  return Buffer.from(value, "base64");
}

export function createWindyServer(service: WindyService, media: MediaService) {
  const server = createServer((request, response) => {
    void (async () => {
      const bound = server.address();
      const port = bound && typeof bound === "object" ? bound.port : undefined;
      const host = request.headers.host ?? "";
      const origin = request.headers.origin;
      if (isIP(request.socket.remoteAddress ?? "") === 0 || request.socket.remoteAddress !== "127.0.0.1" ||
        !["127.0.0.1:" + port, "localhost:" + port].includes(host) ||
        (origin !== undefined && origin !== "http://" + host)) {
        request.resume();
        throw new WindyError("Windy 仅接受本机同源请求。", "forbidden", 403);
      }

      const pathname = new URL(request.url ?? "/", "http://" + host).pathname;
      const method = request.method;
      const store = service.store;
      if (pathname === base + "/researches") {
        if (method === "GET") return json(response, store.researches());
        if (method === "POST") return json(response, await service.research(await body(request)), 201);
      }
      if (pathname === base + "/packages") {
        if (method === "GET") return json(response, store.packages());
        if (method === "POST") {
          const input = record(await body(request));
          return json(response, await service.generate(input.researchId, input.product), 201);
        }
      }

      const researchRoute = pathname.match(/^\/api\/v1\/researches\/([^/]+)(\/export)?$/);
      if (researchRoute && method === "GET") {
        const value = store.research(entityId(researchRoute[1]));
        return researchRoute[2]
          ? file(response, exportResearch(value), "text/markdown; charset=utf-8", "research-" + value.id + ".md")
          : json(response, value);
      }

      const packageRoute = pathname.match(/^\/api\/v1\/packages\/([^/]+)(?:\/(export|adoption|previews))?$/);
      if (packageRoute) {
        const id = entityId(packageRoute[1]);
        const section = packageRoute[2];
        if (method === "GET") {
          const value = store.copyPackage(id);
          const adoption = store.adoption(id);
          const previews = store.previews(id);
          if (section === "export") return file(response, exportPackage(value, store.research(value.researchId), adoption, previews),
            "text/markdown; charset=utf-8", "package-" + id + ".md");
          if (section === "previews") return json(response, previews);
          if (section === "adoption") return json(response, adoption ?? null);
          return json(response, { ...value, adoption: adoption ?? null, previews });
        }
        if (method === "PUT" && section === "adoption") {
          const input = record(await body(request));
          return json(response, service.adopt(id, input.draftId, input.role));
        }
        if (method === "POST" && section === "previews") {
          const input = record(await body(request, 14 * 1024 * 1024));
          return json(response, await media.create(id, input.draftId, {
            audio: optionalBoolean(input.audio, "audio"),
            cover: coverImage(input.coverBase64),
            retry: optionalBoolean(input.retry, "retry"),
          }));
        }
      }

      const asset = pathname.match(/^\/api\/v1\/previews\/([^/]+)\/asset$/);
      if (asset && method === "GET") {
        const id = entityId(asset[1]);
        const result = await media.asset(id);
        return file(response, result.data, result.type, id + (result.type === "audio/mpeg" ? ".mp3" : ".png"));
      }
      throw new WindyError("接口不存在。", "not_found", 404);
    })().catch((error: unknown) => {
      const failure = error instanceof WindyError ? error : new WindyError("Windy 后端无法完成请求。", "internal_error", 500);
      if (!response.headersSent) json(response, { error: { code: failure.code, message: failure.message } }, failure.status);
      else response.destroy();
    });
  });
  return server;
}
