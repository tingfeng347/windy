<p align="center">
  <img src="assets/windy-icon.png" width="144" height="144" alt="Windy 图标">
</p>

<h1 align="center">Windy</h1>

<p align="center">抖音电商赛道研究与周更文案工具</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#功能概览">功能概览</a> ·
  <a href="#从赛道关键词到一周拍摄稿">使用示例</a> ·
  <a href="#文档">文档</a>
</p>

Windy 面向需要持续补充短视频素材的商家、达人和代运营。输入赛道关键词，查看同类作品怎么讲产品、评论区在问什么。选定一份赛道研究，加入商家确认的商品事实，就能生成五条不同角度的日常挂车短视频稿。

## 快速开始

在项目根目录使用 Node.js 24 或更高版本。从源码安装依赖、构建并检查本机配置。

```sh
npm ci
npm run build
npm start -- doctor
```

实际采样需要抖音 CLI 和个人账号授权。Windy 优先查找项目内的 `.tools/douyin-open-cli`，其次查找 PATH；也可用 `WINDY_DOUYIN_CLI` 指定绝对路径。项目联调环境使用经过校验的官方 1.0.6，1.0.10 的实际命令表缺少关键词搜索。用对应 CLI 的 `auth login` 授权后，检查 `doctor` 输出的 `keywordSearch`。该字段表示本地命令是否存在，账号可用性以实际采样响应为准。 [官方安装与登录指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md) · [本项目版本核验](spec/README.md#状态)

| 环境变量 | 用途 |
| --- | --- |
| `DEEPSEEK_API_KEY` | 赛道内容分析和文案生成，Pi SDK 直连 DeepSeek |
| `AI302_KEY` | 按需生成口播试听和封面预览 |
| `WINDY_DOUYIN_CLI` | 可选，指定抖音 CLI 的绝对路径 |
| `WINDY_DATA_DIR` | 可选，指定本地数据目录，默认为项目下的 `.windy/` |

密钥从本机环境读取。 [Pi 的 DeepSeek 配置](https://docs.pi.dev/latest/providers) · [CLI 配置入口](src/cli.ts)

## 功能概览

| 功能 | 可以做什么 |
| --- | --- |
| 赛道采样 | 以关键词采集近七天点赞优先和最新发布的公开作品，支持补充相关词和已知作品链接，共享样本会去重。 |
| 内容与评论分析 | 从文稿、标题简介和评论中提炼内容特点和购买疑问，保留证据引用与采样缺口，方便运营回看原始样本。 |
| 周更文案 | 同一份研究可用于多个 SKU。每个文案包基于该商品已确认的事实生成五条不同角度的稿件。 |
| 审稿与交付 | 查看历史记录，导出研究和文案包为 Markdown，记录商家、达人或运营采用了哪条可拍摄稿。 |
| 素材预览 | 选定稿件后，按需生成口播试听，并用商品实拍图生成封面预览。 |
| 本机集成 | CLI 与本机 HTTP 服务共用 SQLite 工作区，可读取同一批研究、文案包和采用记录。 |

[功能边界与验收](spec/README.md)

## 从赛道关键词到一周拍摄稿

以经营厨房收纳商品的运营为例。先研究内容怎么展示使用场景，以及评论里有哪些值得回应的购买问题。

```sh
npm start -- research "厨房收纳" --related "窄台面收纳"
```

保存返回 JSON 中的 `id`，或用 `npm start -- history` 找回研究 ID。将商家确认的规格和可用素材写入 `商品.json`。下面是文件格式示例。

```json
{
  "sku": "sku-001",
  "name": "台面收纳架",
  "facts": ["架面宽 20 cm"],
  "assets": ["白底商品照片", "厨房台面实拍"]
}
```

把 `RESEARCH_ID` 的值替换成实际研究 ID，再导出研究和生成文案包。

```sh
RESEARCH_ID='填入研究 ID'
npm start -- export research "$RESEARCH_ID" --out 赛道研究.md
npm start -- generate "$RESEARCH_ID" --product 商品.json
```

把 `PACKAGE_ID` 的值替换成生成结果中的 `id`。导出文案包供团队审稿，下例以第一条稿件 `draft-1` 为例。采用前确认该稿可排期，标记待验证的稿件无法采用。补做预览或记录采用后，可用新路径再次导出。

```sh
PACKAGE_ID='填入文案包 ID'
npm start -- export package "$PACKAGE_ID" --out 周更文案.md
npm start -- preview "$PACKAGE_ID" draft-1 --audio --cover 商品实拍.jpg
npm start -- adopt "$PACKAGE_ID" draft-1 --role operator
```

预览可单独选择 `--audio` 或 `--cover`。试听需要 PATH 中的 `ffprobe`，封面接受单张 PNG、JPEG 或 WebP 实拍图。相同请求会复用已有预览。失败或运行超过三分钟时，先核对 302.AI 请求记录，再决定是否用 `--retry`。 [302.AI 口播](https://doc.302.ai/147522051e0) · [PhotoRoom 去背景](https://doc.302.ai/404464960e0)

## 开发

```sh
npm start -- --help
npm run check
npm test
```

用 `npm start -- serve` 在 `127.0.0.1:8765` 启动本机服务。`npm test` 离线验证采样去重、Pi 工具调用、预览请求和 CLI 与 HTTP 的数据共享。真实抖音采样、DeepSeek 与 302.AI 联调，以及商家采用试点仍待验证。 [HTTP 接口](spec/api.md) · [验证记录](spec/README.md#状态)

Pi SDK 显式加载仓库中的赛道采样、内容分析和周更文案三个业务 Skill。302.AI 的开发工具可装到 `.agents/skills/302ai-cli/`，配套 CLI 1.0.5 可放到 `.venv-302ai/` 供开发调试。Windy 的媒体生成由本机后端调用 302.AI 接口。 [Pi SDK 架构决策](docs/adr/0002-embed-pi-sdk.md) · [302.AI CLI Skill](https://github.com/302ai/302ai-cli-skill) · [302.AI CLI 1.0.5](https://pypi.org/project/cli-302ai/1.0.5/)

## 文档

- [文档索引](docs/README.md) 收录架构决策、抖音 CLI 调研和电商平台方案。
- [首版范围与验收](spec/README.md) 说明当前行为、离线验证与待联调项。
- [HTTP 接口](spec/api.md) 提供本地客户端接入契约。
- [领域术语](GLOSSARY.md) 说明赛道研究、商品事实、拍摄稿件与采用记录。
