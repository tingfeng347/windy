# Windy 抖音 CLI 接入调研与产品方案

2026 年 12 月 4 日。调研开始时，Windy 本地目录没有 Git 仓库、源码或 README。以下按新项目评估，以创作者个人使用为起点。

## 建议先做选题工作台

Windy 第一版做「关键词或作品链接 → 有出处的分析 → 可直接开拍的选题卡」。抖音 CLI 提供站内样本，Windy 保存样本、选题和自己的项目素材，DeepSeek 整理观众问题、拆解表达结构、起草原创脚本。作品发布后，再把实际作品和互动快照挂回原选题，才有机会回答「上次从哪条线索出发、拍完之后表现怎样」。

用 WindVim、DSH Workbench 或 Windsite 具身智能展厅做第一批素材。比如搜「AI 编程工作流」或「宇树 G1 拆解」，把评论里的真实问题和自己已有的演示素材配对，输出下一条能拍的视频。这样可以直接检验报告对创作有没有帮助。 [DSH Workbench](https://github.com/tingfeng347/dsh-vscode-workbench) · [Windsite](https://github.com/tingfeng347/windsite)

## 三份东西各做什么

| 组件 | 职责 |
| --- | --- |
| 官方 `douyin-open-cli` | 扫码授权、抖音数据读取、明确授权的写操作。发行包附官方 Skill，包含命令、参数类型、结果处理和场景说明。 |
| `huashu-douyin-kit` | 花叔封装的 Agent Skill。入口是 `SKILL.md`，`references/` 描述八类工作流，`scripts/` 提供 Python 采集、整理、计算和导出，`experience/` 记录实测。脚本可作为参考，例如 `hot.py` 会把每条文稿截到 1,500 字符，`works.py` 用固定比值阈值做内容分型，这些都是作者的实现选择。 |
| Windy | 调官方 CLI、转换并保存数据、管理选题和自己的素材、校验模型输出。百宝箱已经覆盖单次任务，Windy 的差异在于持续积累和追溯。 |

官方版本接口本次返回 `1.0.6`。我下载了 macOS ARM64 发行包，校验发布方给出的 SHA-256，只读取了包内 Markdown。花叔仓库的观察基于 `0.0.39`。下文将新版文档与旧版实测分别标明。 [官方版本接口](https://open.douyin.com/api/douyin/v1/cli/version/) · [官方安装指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md) · [1.0.6 官方发行包](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-1.0.6-darwin-arm64.tar.gz) · [百宝箱入口](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/SKILL.md) · [作者实测](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/experience/%E7%BB%8F%E9%AA%8C.md)

## 官方 CLI 能提供的结构

| 命令组 | 输入、输出与用途 |
| --- | --- |
| `auth` | `login --begin` / `--complete` 适合应用内扫码，按 `data.status` 处理成功和等待，等待时可用 `qr_image_path`、`expires_at`、`retry_after_seconds`。`status` 提供登录状态、过期和权限信息，`logout` 清理登录态。 |
| `search` | V3 有 `all`、`video`、`image-text`、`users`、`vision`。视频搜索按关键词，支持综合、最多点赞、最新发布，以及不限、1 天、7 天、180 天窗口。业务体有 `video_list`、`cursor`、`search_id`、`has_more`，作品可带标题、作者、封面、发布时间、互动数据、`high_quality_text`。图文响应数组为 `data`，新版文档明确它缺完整互动计数及发布时间。图搜还涉及真实设备上下文。 |
| `video` 读 | `list` 查自己的作品，`Cursor` 可传到下一页的 `--max-time`，按毫秒处理。`get` 用作品 ID，`VideoInfo`、`NotExistVideos` 表示详情与未取得项，原始参数可一次查最多 20 个 ID。`text` / `parse` 走同一个服务端接口，产出 `high_quality_text`。已有搜索文稿就复用。 |
| `comment` | `list` 取一级评论，`reply-list` 取回复，按 `--page-token` 分页，页大小 1–50。`create`、`reply` 是本人账号写操作。旧脚本读过 `comments[]` 中的 `text`、`digg_count`、`reply_comment_total`、`create_time`；Windy 若做回复或证据引用，应保留实际评论 ID 及父子关系。 |
| `user`、`history` | `user` 提供资料、喜欢、收藏、互关、关注列表以及 `follower-count`。新版文档给出的 `follower_count` 是当前账号的非负 Int64，只提供当前值，服务端权限仍待账号验证。`history` 有观看视频、观看直播、评论、搜索记录。作者在旧版实测观看约 30 天、搜索词返回加密字段，实际覆盖和词的可读性需按当前账户核验。 |
| `video` 写 | `upload` 返回上传媒体 ID，`upload-image` 返回封面 `image_id`，`publish` 组合投稿参数。作品 ID 与上传媒体 ID 用途不同，封面参数 `custom_cover_image_url` 接受封面 `image_id`。提交、审核和可见性分别记录，响应不明确时先查作品状态。 |
| `avatar`、`high-code-avatar` | 前者管理分身、协议、人设、音色、场景及运行时，后者查询模板和代码包、上传 ZIP、提交发布、查询部署状态。官方托管与自建代码可按场景切换，场景包括 AI 聊天、私聊、评论。 |
| `self`、`help` | 管理版本、检查更新、查看本地命令。官方安装版 macOS/Linux 的普通命令可能先检测并更新再执行业务，升级提示在 stderr。 |

表中新版依据为官方发行包内的 `SKILL.md` 和 `references/`。旧版字段及包装路径依据百宝箱的脚本。 [1.0.6 官方发行包](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-1.0.6-darwin-arm64.tar.gz) · [拆解脚本](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/scripts/breakdown.py) · [热点脚本](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/scripts/hot.py) · [作者实测](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/experience/%E7%BB%8F%E9%AA%8C.md)

### 接入时要处理的差异

- 默认 stdout 是 JSON。先看进程退出状态和 `ok`，再解读 `data` 里的业务结果。花叔脚本的旧版样本通过 `data.result` 取业务体，也遇到过结果在 `data.http_responses[].body.data` 的情况。新版文档说明失败响应也可能保留业务体，多步操作应按每步结果判断。维持少量经真实样本验证的解析分支、记录 CLI 版本和 LogID，便于定位协议变更。 [1.0.6 官方发行包](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-1.0.6-darwin-arm64.tar.gz) · [拆解脚本](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/scripts/breakdown.py)
- 搜索分页使用上一页 `cursor`、首刷 `search_id` 和 `has_more`，自己的作品按时间游标，评论按页游标。旧版详情脚本从 `VideoInfo[id].ItemInfo` 读取 `BaseInfo`、`StatisticsInfo`、`ShareInfo`。作品和评论的 64 位 ID 建议在解码时保留精度并在 Windy 中用字符串存储。各命令的字段大小写、时间单位和缺值语义逐个转换，计数缺失与 0 分开存。 [1.0.6 官方发行包](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-1.0.6-darwin-arm64.tar.gz) · [旧版拆解脚本](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/scripts/breakdown.py)
- 关键词搜索产出的是筛选样本。官方命令表未列全站热榜、推荐流、按主页列出他人全部作品、视频下载、点赞/关注/收藏写入，或主动收发私信的通用命令。没有文稿时可以用标题、简介、可见评论做低证据级分析，并标明采集范围。旧版作者的文稿覆盖率是个别样本观察。 [1.0.6 官方发行包](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-1.0.6-darwin-arm64.tar.gz) · [旧版能力实测](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/references/%E8%83%BD%E5%81%9A%E4%B8%8E%E4%B8%8D%E8%83%BD%E5%81%9A.md)
- 作品复盘先用实际获得的点赞、评论、分享、收藏。没有播放、完播或单条涨粉字段的可用证据时，界面可展示「每百赞收藏数」等互动结构，以及两次采集的计数变化。账号级粉丝快照差分只反映观察区间的账号变化，不能归因于单条作品。 [新版粉丝数文档所在发行包](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-1.0.6-darwin-arm64.tar.gz) · [旧版复盘脚本](https://github.com/alchaincyf/huashu-douyin-kit/blob/main/scripts/works.py)
- 官方公告列出个人账号支持。配套文档说明登录请求默认申请整套权限，业务前遇 Access Token 过期会尝试续期，刷新凭据失效或缺失时 `AUTH_REQUIRED` 才提示重扫。按实时状态处理，授权有效期不写死。Windy 自身可以将首版命令限制为只读。 [抖音开放平台公告](https://developer.open-douyin.com/forum/synthesize/post/6b11b48ad8bbe09fad62690b) · [官方安装指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md) · [1.0.6 官方发行包](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-1.0.6-darwin-arm64.tar.gz)

## Windy 可以做的五个方向

| 方案 | 第一版交付 | 判断 |
| --- | --- | --- |
| **A. 选题工作台** | 输关键词或抖音分享链接，呈现样本、文稿覆盖和评论问题。挑自己的产品或素材，生成带证据编号、开头、演示步骤和素材清单的选题卡，可保存和导出 Markdown。 | **首选。** 可以一条素材就开始验证，多个项目也可共用。关键是选题能否马上拿去拍，以及证据能否点回原作品。 |
| **B. 创作者周报与选题复盘** | 导入自己的作品，按主题和系列比较互动结构，定期记录计数与粉丝快照。把反复出现的评论问题变成下一条视频的清单。 | 最适合已经连续更新的账号。用两次独立采集验证差分，记录发出后的观察时间，避免拿新作与长期累计的旧作直接比较。 |
| **C. 个人兴趣资料库** | 从手动收藏链接或抖音收藏、小范围观看记录形成私有阅读队列。保存原链接、文稿和个人笔记，支持标签、查找及导出。 | 对个人有用，开发范围小。私密行为可在本机整理，送模型时仅传用户选定的条目或汇总词；历史记录窗口与文稿缺失会影响完整度。 |
| **D. 从成片到投稿的审核台** | 选择本地成片和封面，生成标题、描述和话题草稿，导出审阅单。后续再接官方上传、投稿回执及状态核对。 | 已经有成片时才直接省步骤。确认页展示目标账号、文件和最终文案；提交超时后先核对远端状态，避免重复投稿。 |
| **E. DeepSeek 项目问答分身** | 在抖音 AI 聊天里回答 WindVim、DSH Workbench 等项目的安装与使用问题，回答引用对应项目文档，按需附已有抖音作品卡。 | 适合做独立展示。先验证账号场景权限和模型服务网络可达，再做自建部署。需要维护对话、来源内容和部署状态，开工成本高于 A。 |

发布或分身写操作依官方流程确认目标、内容和结果。`--yes` 是执行参数，`--dry-run` 是本地预览。平台对授权数据、自动互动和发布内容的具体要求见使用说明。 [官方安装指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md) · [抖音 CLI 使用说明](https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html)

若想做一个可在抖音内体验的 3D 小展品，还可以研究独立的「兴趣卡 CLI」，例如把 G1 拆解做成点击辨认部件的互动卡。它有自己的授权与工程拉取流程，适合作为 Windsite 内容的独立实验。 [兴趣卡 CLI 官方指南](https://lf3-static.bytednsdoc.com/obj/eden-cn/nuptubqnuhbo/interest-card-cli-installation-guide.md) · [Windsite 项目](https://github.com/tingfeng347/windsite)

## DeepSeek 的三种接法

1. **Windy 内置 DeepSeek。** 本地应用用固定命令取得数据、做筛选和统计，再调用 OpenAI 兼容的 `POST /chat/completions`，模型先用 `deepseek-flash`。让模型输出主题、主要问题、建议选题、脚本提纲及 `evidence_ids`。用 JSON 模式确保可机器读取，再由 Windy 校验字段、引用、空输出与截断。可以把自己提供的封面、关键帧交给 Flash 理解，或把自己提供的音轨交给独立语音识别接口。官方对话接口目前文档列的是文本、图片、文件内容块，直接输入原视频的能力没有得到验证。 [首次调用](https://api-docs.deepseek.com/zh-cn/) · [JSON Output](https://api-docs.deepseek.com/zh-cn/guides/json_mode/) · [图像理解](https://api-docs.deepseek.com/zh-cn/guides/vision/) · [语音识别](https://api-docs.deepseek.com/zh-cn/guides/asr/)
2. **用 DeepSeek Harness 或 Codex 跑工作流。** DSH 可发现项目 `.dsh/skills`、`.agents/skills` 里的 Skill，并通过已配置的 Shell 在本机调用 CLI。适合先验证提问方式和报告模板，产物导入 Windy。Codex 也有官方 DeepSeek 模型接入文档。 [DeepSeek Harness Skill](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/skills) · [DSH Shell](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/shell.html) · [DeepSeek 接入 Codex](https://api-docs.deepseek.com/zh-cn/guides/responses_api/)
3. **抖音自建分身内接 DeepSeek。** 官方 `1.0.6` 随包 `avatar.md` 明确举了 DeepSeek 服务接入的例子。用 `high-code-avatar get` 取 Node.js 模板，在 `chat()` 接 DeepSeek 服务地址和模型名，按部署环境注入凭据。经 `code upload`、`publish start`、`publish status` 达到 `DEPLOYED`，再把目标场景切到自建运行时。抖音云必须能访问模型端点，账号权限、部署环境的密钥配置及端内真实响应仍需验证。官方托管场景由抖音提供模型。 [官方发行包的 `references/avatar.md`](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-1.0.6-darwin-arm64.tar.gz) · [抖音 AI 分身功能开通协议](https://developer.open-douyin.com/docs/resource/zh-CN/ai-avatar/operation/service-agreement/open-agreement)

## 选题型 MVP 的最小结构

```text
用户输入关键词或作品链接
  → Windy 本地适配层调用官方 CLI
  → 规范化作品、互动快照、文稿状态和评论证据
  → DeepSeek 生成有引用的选题与脚本
  → 保存选题卡并可导出 Markdown
```

项目级 Skill 与本地 Web 界面可以共用适配层。先用你熟悉的 DSH 或命令行试输出，确定一张选题卡的字段后，再决定是否加界面。可用 SQLite 保存作品、采集时间、互动快照、选题卡以及来源关联。抖音登录凭据由 CLI 持有，DeepSeek 密钥配置在本地服务一侧。模型收到的评论和文稿按待分析数据处理，模型返回的内容只进入选题卡字段。

建议先约定四种 Windy 数据对象。下面是设计稿，命名由 Windy 控制。

| 对象 | 首版字段 |
| --- | --- |
| 作品 | `item_id`、`source_url`、`title`、`published_at`、`transcript_status` |
| 采集记录 | `query`、`filters`、`fetched_at`、`cli_version`、`sample_size` |
| 证据 | `evidence_id`、`item_id`、`kind`、`excerpt`、可选的评论 ID 或文稿位置 |
| 选题卡 | `angle`、`opening`、`outline`、`assets_needed`、`evidence_ids` |

建议用以下三种输入验收。

1. 搜「AI 编程工作流」或「宇树 G1 拆解」，记录关键词、筛选设置、采集时间与样本量，让每条选题能定位到具体作品、文稿片段或评论。
2. 输入一条没有文稿的作品链接，仍能输出基于现有证据的卡片，并清楚标记缺失证据。
3. 用同一作品的两次样本验证字段缺失、整数精度和快照差分。遇授权过期或接口频控时，为本次采集记录实际原因。

本次核验覆盖本地项目目录、上游源码、官方发行文档和 DeepSeek API 文档。未安装或运行抖音 CLI，未扫码获取真实业务响应，未调用 DeepSeek 或部署分身。上线前的重点验证项是当前账号的搜索、作品详情、文稿及评论可用性，以及分身场景对自建模型的运行条件。
