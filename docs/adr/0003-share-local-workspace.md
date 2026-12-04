# CLI 和本机 HTTP 共用服务与工作区

首版由运营在终端试跑，后续本地 Web 要接着读取同一份历史。CLI 直接调用共享业务服务，HTTP 将同一个服务暴露给本机，两者使用同一 SQLite 工作区。运营跑 CLI 时省去启动服务的步骤，Web 也能沿用原有数据和采用规则。 [CLI](../../src/cli.ts) · [HTTP](../../src/http.ts) · [SQLite 工作区](../../src/db.ts)
