# Dashy MCP Server

零依赖 Node 20+ Model Context Protocol (MCP) stdio 服务器，复用 Dashy 现有 `Agent API`（`X-Agent-Api-Key` 白名单鉴权），让你在 **Cursor / Claude Desktop / Antigravity** 对话中一句话把思考整理成 Dashy 草稿、读取往期文章或调用刊物级排版导演。

## 暴露工具清单

| 工具名 | 说明 |
|---|---|
| `dashy_status` | 检查 MCP 连接状态、绑定账号与可用能力 |
| `dashy_list_articles` | 列出工作台最近文章（ID、标题、阶段） |
| `dashy_get_article` | 读取指定文章的标题、写作目标、素材与正文 |
| `dashy_save_article` | 创建新草稿或更新指定文章，并返回工作台与排版页直达链接 |
| `dashy_list_templates` | 列出可用的刊物级公众号排版主题 |
| `dashy_enhance_layout` | 对 Markdown 执行刊物级版式编排（拆长段、补导读卡/指标条/高亮） |

## 客户端配置示例（Cursor / Claude Desktop / Antigravity）

```json
{
  "mcpServers": {
    "dashy": {
      "command": "node",
      "args": ["/绝对路径/autowriting/mcp-server/index.mjs"],
      "env": {
        "DASHY_URL": "https://0oq8he.site",
        "DASHY_AGENT_KEY": "<你的服务端 AGENT_API_KEY>"
      }
    }
  }
}
```

> 安全提示：请只在服务端环境变量中开启 `AGENT_API_KEY`，并在本机客户端配置中填入该密钥，切勿提交到 Git 仓库。
