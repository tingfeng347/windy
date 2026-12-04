# 用 Pi SDK 运行 Windy 的 Agent

Windy 需要以独立 CLI 和本机服务运行电商流程，同时复用模型调用、工具循环和会话机制。选择嵌入 Pi SDK，由 Windy 显式加载业务 Skill，并提供受控的抖音工具和结果校验。直接使用 Agent Core 会把 Skill 加载与会话装配带回 Windy，嵌入 SDK 可以减少这部分维护。 [Agent 实现](../../src/pi.ts) · [Pi SDK](https://docs.pi.dev/latest/sdk)
