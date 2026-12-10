# js —— 服务器监控逻辑

| 文件 | 用途 |
|---|---|
| `mock-data.js` | 虚拟数据生成器，模拟 `/api/monitor/summary`、`/api/monitor/history`、`/api/monitor/processes` 三个接口；接真实接口时替换这三个函数 |
| `server-monitor.js` | 页面主逻辑：原生 DOM 渲染、指标环、ECharts 趋势图、平滑与线性回归预测、10 秒自动刷新、主题切换 |
