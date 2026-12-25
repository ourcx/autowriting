# Dashy Web 开发说明

`web/` 包含 React + TypeScript 前端和 Express 后端。开发时 Vite 将 `/api` 请求转发给 Express；生产构建生成 `web/dist/`，可由 Express 或 Nginx 提供静态页面。产品演示和写作流程见[项目首页](../README.md)。

## 本地联调

以下命令在仓库根目录执行。CI 使用 Node.js 24，本地已验证 Node.js 24.24.0（含 npm、npx）搭配 pnpm 10.32.1。安装时如果 SQLite 或向量索引模块需要本机编译，请先准备 Python 3、make 和 C++ 编译工具。

```bash
pnpm --dir web install --frozen-lockfile
pnpm --dir web start
```

打开 <http://localhost:5173>。如果前端迟迟没有启动，先查看终端中的 `server` 输出，并检查 <http://localhost:3000/health>。联合启动脚本会等待这个地址返回成功。需要分别调试时，在两个终端运行 `pnpm --dir web server` 和 `pnpm --dir web dev`。

管理员可在「AI 平台配置」设置模型。需要用环境变量指定目录或配置服务时，可参照 [.env.example](.env.example) 填写 `web/.env`。后端优先读取这个文件，找不到时再读取仓库根目录的 `.env`。自托管实例对外开放前，请设置独立的 `JWT_SECRET` 并修改初始管理员密码。

## 代码入口

| 要改什么 | 从哪里看 |
| --- | --- |
| 页面与导航 | [src/App.tsx](src/App.tsx) 注册路由，并为手机选择对应页面。桌面和移动端页面在 [src/pages/](src/pages/) |
| 后端 API | [server.ts](server.ts) 挂载路由，中间件和各业务处理器位于 [server/](server/) |
| 数据和路径 | [server/db.ts](server/db.ts) 初始化 SQLite；[server/config.ts](server/config.ts) 定义草稿、上传文件、日志和写作规范的路径 |
| 前后端共用的数据结构 | [shared/](shared/) 存放文章地址、平台配置和发布参数等共享定义 |

## 验证与部署

| 命令（在仓库根目录运行） | 用途 |
| --- | --- |
| `pnpm --dir web verify` | 提交前运行 ESLint、架构检查、增量类型检查、业务回归和前端构建 |
| `pnpm --dir web smoke` | 改动 API、鉴权或路由后，用临时数据启动后端并验证接口。默认使用 3000 端口，可用 `SMOKE_PORT` 指定空闲端口 |
| `pnpm --dir web build` | 单独构建前端，产物写入 `web/dist/` |

按模块运行的测试见 [package.json](package.json)。Docker 启动、PM2 配置和运行数据备份见[部署指南](../docs/DEPLOYMENT.md)。
