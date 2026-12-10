# server-monitor —— 服务器监控页面 🖥️

从 GEO 外包项目的 CRM 系统 `frontend/src/pages/monitor` 移植而来（Vue 版为底本，参考 geo-assistant 的 React 版补齐细节），去掉 Vue 和 Element Plus 依赖，改成纯 HTML + CSS + JS，内置虚拟数据。

## 直系文件 📄

| 文件 | 用途 |
|---|---|
| `index.html` | 页面结构：顶部信息条、阈值图例、四张指标环卡、时间范围切换、三张趋势图、趋势预测、Top 进程表 |
| `css/server-monitor.css` | 页面样式，从原 `page.css` 移植，选择器统一 `.page-monitor` 前缀 |
| `css/theme.css` | 主题变量与基础组件（卡片 / 按钮 / 表格 / 动效），从原项目 `shared/theme.css` 摘取本页用到的部分 |
| `js/mock-data.js` | 虚拟数据生成器：实时指标、历史采样、Top 进程，带随机波动模拟真实采集 |
| `js/server-monitor.js` | 页面逻辑：原生 DOM 渲染、ECharts 绘图、线性回归预测、10 秒自动刷新 |
| `vendor/echarts.min.js` | ECharts 5 本地副本，离线可用 |

## 保留的能力 ✅

- 四张指标环：CPU / 内存 / 磁盘 / 系统负载，阈值 <60% 绿、60%~80% 黄、≥80% 红
- 三张趋势图：CPU / 内存 / 磁盘，含原始线、平滑线、峰值线、趋势虚线四层
- 时间范围：上线至今 / 30 分钟 / 1 小时 / 6 小时 / 24 小时 / 3 天 / 7 天 / 30 天 / 90 天 / 自定义
- 趋势与预测：当前值、均值、峰值、每日涨幅、扩容时间预测
- Top 进程表：按 CPU / 内存排序
- 入场动画：卡片错峰上浮、表格逐行淡入
- 深色模式：右上角按钮切换

## 注意事项 ⚠️

- 数据全部来自 `js/mock-data.js`，接真实接口时替换 `loadSummary / loadHistory / loadProcesses` 三个函数即可
- 所有颜色、间距、圆角走 CSS 变量，改主题只改 `css/theme.css`
- 原页面依赖后端 `/api/monitor/*` 接口，这里用虚拟数据替代，接口字段结构保持原样
