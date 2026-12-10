# server-monitor —— 服务器监控页面 🖥️

从 GEO 外包项目的 CRM 系统 `frontend/src/pages/monitor` 移植而来（Vue 版为底本，参考 geo-assistant 的 React 版补齐细节），去掉 Vue 和 Element Plus 依赖，改成纯 HTML + CSS + JS，内置虚拟数据。

## 直系文件 📄

| 文件 | 用途 |
|---|---|
| `index.html` | 页面结构：顶部信息条、阈值图例、六张指标环卡（三列两行）、区块导航、时间范围切换、三张趋势图、磁盘与网络、服务健康、主机细节、硬件状态、告警与事件、安全运维、趋势预测、Top 进程表 |
| `css/server-monitor.css` | 页面样式，从原 `page.css` 移植，选择器统一 `.page-monitor` 前缀 |
| `css/theme.css` | 主题变量与基础组件（卡片 / 按钮 / 表格 / 动效），从原项目 `shared/theme.css` 摘取本页用到的部分 |
| `js/mock-data.js` | 虚拟数据生成器：实时指标、历史采样、Top 进程、告警、事件、服务端点、依赖组件，数据之间保持自洽 |
| `js/server-monitor.js` | 页面逻辑：原生 DOM 渲染、ECharts 绘图、线性回归预测、滚动入场、多图联动、CSV 导出、10 秒自动刷新 |
| `vendor/echarts.min.js` | ECharts 5 本地副本，离线可用 |

## 保留的能力 ✅

- 六张指标环：CPU / 内存 / 磁盘 / 系统负载 / GPU / 磁盘 IO，阈值 <60% 绿、60%~80% 黄、≥80% 红
- GPU 环数据取自 summary.gpu（name / util / memUsedMb / memTotalMb / tempC），磁盘 IO 环取自 summary.diskIO（readIops / writeIops / awaitMs / util / queueDepth），接真实接口时保持字段名即可
- 三张趋势图：CPU / 内存 / 磁盘，含原始线、平滑线、峰值线、趋势虚线四层
- 时间范围：上线至今 / 30 分钟 / 1 小时 / 6 小时 / 24 小时 / 3 天 / 7 天 / 30 天 / 90 天 / 自定义
- 磁盘与网络：读写 IOPS、吞吐、平均延迟、利用率、iowait、丢包率、错误包、TCP 重传率、网络延迟（RTT 与 DNS 解析）、带宽利用率、TCP 连接状态
- 服务健康：QPS、P50/P95/P99 延迟、错误率、Apdex，端点健康检查与证书到期，依赖组件（MySQL / Redis / RabbitMQ / Elasticsearch）
- 主机细节：CPU 各态（user / sys / iowait / steal）、温度与频率、运行队列、上下文切换、可用内存与缓存、OOM 次数、Swap 换入/换出速率、系统日志错误数、多挂载点与 inode、文件系统读写状态、线程 / 句柄 / 僵尸进程
- 硬件状态：风扇转速、电源功率、RAID 阵列、内存 ECC、GPU 利用率与温度
- 告警与事件：按当前指标推导的活跃告警、最近恢复的告警、近 48 小时运维事件时间线
- 安全与运维：24h 登录失败、待安装补丁、最近备份、HTTPS 证书、主机到期、许可证到期
- 趋势与预测：当前值、均值、峰值、每日涨幅、扩容时间预测
- Top 进程表：按 CPU / 内存排序
- 交互：区块导航吸顶高亮、七图十字线联动、指标卡下钻、CSV 导出、对比昨日基线
- 入场动画：滚动到组件才触发——卡片错峰上浮，指标环与中心数字从 0 增长到目标值（先快后慢），趋势图在滚到时才绘制，表格逐行淡入
- 深色模式：右上角按钮切换

## 注意事项 ⚠️

- 数据全部来自 `js/mock-data.js`，接真实接口时替换 `getSummary / getHistory / getProcesses / getAlerts / getEvents` 即可，字段结构保持原样
- 所有颜色、间距、圆角走 CSS 变量，改主题只改 `css/theme.css`
- 新增模块的图表沿用 `MAX_CHART_POINTS`（600 点）抽稀与 12 点移动平均，改数据源时无需再处理
- 滚动入场阈值在 `js/server-monitor.js` 的 `revealObserver`（露出 20% 触发），锚点跳转有滚动兜底
- 「对比昨日」按 10 分钟采样折算一天 144 个点做偏移，采样粒度变了要同步改 `POINTS_PER_DAY`
- 动效策略：始终播放完整入场动画，不跟随系统的「减少动态效果」设置；如需恢复无障碍降级，在 `css/theme.css` 加回 `prefers-reduced-motion` 媒体查询，并把 `js/server-monitor.js` 里 `MOTION.enabled` 改回 `matchMedia` 判断
