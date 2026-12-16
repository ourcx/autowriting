module.exports = {
  apps: [{
    name: 'autowriting',
    // 让 PM2 直接托管真实 Node 进程，再通过 tsx 的 Node import hook 加载 TypeScript。
    // 若把 tsx CLI 设为 interpreter，tsx 会再派生一个 Node 子进程，PM2 只能看到
    // 包装进程的内存，max_memory_restart 无法保护真正承载请求的服务进程。
    // 注意：不要改为 server.js，项目不编译 TS 为 JS
    // 如果 PM2 报 ERR_MODULE_NOT_FOUND: server.js，说明缓存了旧进程配置
    // 解决：pm2 delete autowriting && pm2 start ecosystem.config.cjs
    script: './server.ts',
    interpreter: 'node',
    node_args: ['--max-old-space-size=512', '--import', 'tsx'],

    // 多实例配置（根据 CPU 核心数）
    instances: 1,  // 单核服务器用 1，多核可用 'max' 或具体数字
    exec_mode: 'fork',  // cluster 模式适合无状态应用
    
    // 自动重启策略
    autorestart: true,
    max_restarts: 10,  // 10 次重启后停止（防止无限重启）
    min_uptime: '10s',  // 至少运行 10 秒才算成功启动
    max_memory_restart: '768M',  // 1.6G RAM + 2G Swap 下为写作 Agent + RAG + Playwright 留出峰值缓冲
    
    // 环境变量
    env: {
      NODE_ENV: 'production',
      PORT: 3000,
      // 在虚拟显示器中运行完整 Chromium，避免 headless shell 暴露不一致的浏览器能力。
      DISPLAY: ':99',
      PUBLIC_BROWSER_HEADED: 'true',
      // 部署脚本把当前 Playwright Chromium 的 setuid sandbox 安装到固定路径。
      CHROME_DEVEL_SANDBOX: '/home/admin/.cache/ms-playwright/chrome-sandbox'
    },
    
    // 日志配置
    error_file: './logs/pm2-error.log',
    out_file: './logs/pm2-out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true,
    
    // 优雅退出
    kill_timeout: 5000,  // 5 秒后强制杀死
    listen_timeout: 3000,  // 3 秒内未监听端口视为启动失败
    
    // 监控文件变化（生产环境关闭）
    watch: false,
    
    // cron 重启（可选，每天凌晨 4 点重启）
    // cron_restart: '0 4 * * *',
  }, {
    name: 'autowriting-watchdog',
    script: './scripts/health-watchdog.mjs',
    interpreter: 'node',
    instances: 1,
    exec_mode: 'fork',
    autorestart: true,
    max_restarts: 10,
    min_uptime: '10s',
    max_memory_restart: '80M',
    env: {
      NODE_ENV: 'production',
      WATCHDOG_HEALTH_URL: 'http://127.0.0.1:3000/health',
      WATCHDOG_INTERVAL_MS: 15000,
      WATCHDOG_TIMEOUT_MS: 5000,
      WATCHDOG_FAILURE_THRESHOLD: 4,
      WATCHDOG_RESTART_COOLDOWN_MS: 300000
    },
    error_file: './logs/watchdog-error.log',
    out_file: './logs/watchdog-out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true,
    watch: false,
  }]
}
