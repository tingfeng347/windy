# Windy 本机 HTTP 接口

契约版本 `/api/v1`。监听 `127.0.0.1`，浏览器请求须与服务同源。带请求体的接口接收 `application/json`，常规请求上限 128 KiB，预览请求上限 14 MiB。时间使用 UTC ISO 8601。

## 赛道研究

### POST /api/v1/researches

采样并保存研究结果。请求中的 `keyword` 是必填赛道词，最长 80 字符；`relatedKeywords` 是可选的补充词数组，最多两个；`links` 是可选的抖音作品链接或 ID 数组，最多五个。返回 201 和研究记录。空样本仍可生成一份标记局限的研究。

```json
{"keyword":"厨房收纳","relatedKeywords":["窄台面收纳"],"links":[]}
```

### GET /api/v1/researches

返回最近 100 份研究，按创建顺序倒序。

### GET /api/v1/researches/{id}

按研究 ID 返回单份研究。`Research` 的权威类型见 [domain.ts](../src/domain.ts)。`input` 是原始搜索输入；`sampling` 记录每次成功搜索的 `keyword`、`sort`、时间范围 `days` 和条数 `collected`；`videos` 包含作品标识 `id`、原链接 `url`、标题 `title`、简介 `description`、文稿 `transcript` 及样本分组 `cohorts`，作者、点赞和发布时间在可用时出现；`evidence` 记录引用 ID、作品 ID、证据类别和摘录；`inspectedVideoIds` 和 `commentSampleCount` 表示补查范围；`warnings` 记录局限；`analysis` 包含总结、分类观察和购买疑问及其证据引用。

### GET /api/v1/researches/{id}/export

下载研究 Markdown，内容类型 `text/markdown; charset=utf-8`。

## 周更文案包

### POST /api/v1/packages

从已保存的研究生成文案。请求的 `researchId` 指定研究，`product.sku` 和 `product.name` 分别是商品标识和名称，`product.facts` 是 1 至 12 条已确认事实，`product.assets` 为可选的拍摄素材说明。返回 201 和文案包。

```json
{"researchId":"研究ID","product":{"sku":"sku-001","name":"收纳架","facts":["架面宽20cm"],"assets":["台面实拍图"]}}
```

### GET /api/v1/packages

返回最近 100 份文案包，按创建顺序倒序。

### GET /api/v1/packages/{id}

返回文案包与附加的 `adoption`（采用记录或 `null`）和 `previews`（预览记录数组）。`researchId` 关联研究，`product` 保存商品事实快照。`drafts` 中的 `angle`、`title`、`description`、`script`、`shots`、`productCardHint` 表示创意角度、标题、简介、完整口播、镜头和商品卡承接；`evidenceIds` 与 `factIds` 是研究和事实引用；`checks` 是待核对事项；`status` 为 `ready` 或 `needs_verification`。

### GET /api/v1/packages/{id}/export

下载文案 Markdown，内容类型 `text/markdown; charset=utf-8`。

### PUT /api/v1/packages/{id}/adoption

请求 `draftId` 选择稿件，`role` 可取 `merchant`、`creator` 或 `operator`。返回 `packageId`、`draftId`、`role`、`adoptedAt`。同一选择重复提交复用原记录，待验证稿返回 409。

### GET /api/v1/packages/{id}/adoption

返回当前采用记录，尚未选稿时返回 `null`。

## 口播与封面

### POST /api/v1/packages/{id}/previews

请求的 `draftId` 必填，`audio: true` 生成口播，`coverBase64` 为可选的单张商品图片 Base64，原文件最多 10 MiB。两项至少选一项。可选 `retry: true` 显式重试已失败或处于运行状态超过三分钟的任务。建议先核对 302.AI 请求记录。返回预览记录数组，每条包含 `id`、`packageId`、`draftId`、媒体类别 `kind`、任务 `status` 和 `createdAt`。成功后提供相对路径 `file`，口播还返回秒数 `durationSeconds`；失败时有 `error`。相同稿件和媒体输入复用记录。

### GET /api/v1/packages/{id}/previews

返回这个文案包的全部预览记录。

### GET /api/v1/previews/{id}/asset

下载一份已完成的媒体文件，口播返回 `audio/mpeg`，封面返回 `image/png`。

## 错误

错误格式为 `{"error":{"code":"invalid_input","message":"中文说明"}}`。400 表示输入错误，401 表示抖音未授权，403 表示异源请求，404 表示记录或端点不存在，409 表示稿件状态不允许采用，413 和 415 分别表示请求过大和媒体类型不支持，422 表示模型结果校验失败，502–504 表示依赖、配置或超时问题。
