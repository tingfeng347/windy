# Windy

输入抖音赛道关键词，查看同类作品的文稿、标题简介和购买疑问。加入商家确认的商品事实后，生成一周的日常挂车短视频稿。选定稿件可生成口播试听和商品封面预览。

## 开始使用

需要 Node.js 24。真正采样需要抖音 CLI 的个人账号授权，赛道拆解和文案使用 DeepSeek 直连密钥。生成 302.AI 预览时才使用 302.AI 密钥。密钥从本机环境读取。

```sh
npm ci
npm run build
npm start -- doctor
```

默认搜索项目内 `.tools/douyin-open-cli` 和 PATH，也可用 `WINDY_DOUYIN_CLI` 指定绝对路径。项目内使用经校验的官方 1.0.6，因为 1.0.10 的实际命令表缺少关键词搜索。`doctor` 的 `keywordSearch` 表示本地命令是否存在，接口是否可用以账号授权后的实际响应为准。授权使用官方 `auth login`，模型设置 `DEEPSEEK_API_KEY`。 [抖音 CLI 安装与登录](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md) · [Pi 的 DeepSeek 配置](https://docs.pi.dev/latest/providers)

```sh
npm start -- research "厨房收纳" --related "窄台面收纳"
npm start -- export research <研究ID> --out 赛道研究.md
npm start -- generate <研究ID> --product 商品.json
npm start -- export package <文案包ID> --out 周更文案.md
npm start -- preview <文案包ID> draft-1 --audio --cover 商品实拍.jpg
npm start -- adopt <文案包ID> draft-1 --role operator
```

`商品.json` 使用以下结构，事实和素材请换成商家已确认的内容。

```json
{
  "sku": "sku-001",
  "name": "台面收纳架",
  "facts": ["架面宽 20 cm"],
  "assets": ["白底商品照片", "厨房台面实拍"]
}
```

口播试听需要 `AI302_KEY` 和 PATH 中的 `ffprobe`。封面预览支持单张 PNG、JPEG 或 WebP 商品实拍图。相同的预览会复用已有记录。失败或运行超过三分钟时，请先核对 302.AI 请求记录，再决定是否使用 `--retry`。 [302.AI 口播](https://doc.302.ai/147522051e0) · [PhotoRoom 去背景](https://doc.302.ai/404464960e0)

本地默认数据目录为 `.windy/`，可通过 `WINDY_DATA_DIR` 更换。`npm start -- serve` 启动 `127.0.0.1:8765` 的 [HTTP 接口](spec/api.md)。CLI 与 HTTP 可读取同一工作区的数据。

## 302.AI 开发 Skill

官方 Skill 的项目安装位置为 `.agents/skills/302ai-cli/`，配套 `cli_302ai==1.0.5` 位于 `.venv-302ai/`。Windy 内的三个业务 Skill 由 Pi SDK 显式加载，业务媒体接口由 Windy 后端调用。 [302.AI CLI Skill](https://github.com/302ai/302ai-cli-skill) · [CLI 1.0.5](https://pypi.org/project/cli-302ai/1.0.5/)

## 验证

`npm test` 运行离线验证，包括 CLI 与 HTTP 数据共享、Pi 多轮业务工具调用、抖音样本去重和 302.AI 请求格式。 [实现范围与验证记录](spec/README.md)

项目术语、架构决策和早期调研可从[文档索引](docs/README.md)查阅。
