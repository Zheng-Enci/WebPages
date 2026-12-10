/**
 * 服务器监控 —— 页面主逻辑（原生 JS）
 *
 * @description 从 GEO 项目 CRM 前端 pages/monitor/page.vue 移植
 * 原文件用 Vue 3 的 setup + computed + watch，这里改写为原生 DOM + 定时刷新
 * 指标计算、平滑算法、线性回归预测、ECharts 配置与原实现保持一致
 */

(function () {
    'use strict';

    // ===================== 常量 =====================

    /** 自动刷新间隔 */
    const REFRESH_MS = 10000;

    /** 图表时间范围预设，自定义时长为 0，由两个 datetime-local 输入决定 */
    const RANGE_PRESETS = [
        { key: 'all', label: '上线至今', ms: 0 },
        { key: '30m', label: '30 分钟', ms: 30 * 60 * 1000 },
        { key: '1h', label: '1 小时', ms: 60 * 60 * 1000 },
        { key: '6h', label: '6 小时', ms: 6 * 60 * 60 * 1000 },
        { key: '24h', label: '24 小时', ms: 24 * 60 * 60 * 1000 },
        { key: '3d', label: '3 天', ms: 3 * 24 * 60 * 60 * 1000 },
        { key: '7d', label: '7 天', ms: 7 * 24 * 60 * 60 * 1000 },
        { key: '30d', label: '30 天', ms: 30 * 24 * 60 * 60 * 1000 },
        { key: '90d', label: '90 天', ms: 90 * 24 * 60 * 60 * 1000 }
    ];

    /** 指标环半径与周长 */
    const RING_RADIUS = 42;
    const RING_CIRCUM = 2 * Math.PI * RING_RADIUS;

    /** 状态文案 */
    const STATE_LABEL = { success: '正常', warning: '注意', danger: '告警', unknown: '未知' };

    /** 需要关注的三项指标与其扩容线 */
    const INSIGHT_METRICS = [
        { key: 'cpu', title: 'CPU', field: 'cpuUsage', peakField: 'cpuPeak', expand: 85 },
        { key: 'memory', title: '内存', field: 'memoryUsage', peakField: 'memoryPeak', expand: 90 },
        { key: 'disk', title: '磁盘', field: 'diskUsage', peakField: 'diskPeak', expand: 80 }
    ];

    /** 跨度太短时回归斜率噪声极大，预测没有参考价值 */
    const MIN_FORECAST_SPAN = 6 * 3600 * 1000;

    /** 单条曲线最多绘制点数：图表只有几百像素宽，再多点也画不出细节，只会拖慢入场动画 */
    const MAX_CHART_POINTS = 600;

    /** 入场动效配置：始终播放完整动画（按要求忽略系统的「减少动态效果」设置） */
    const MOTION = {
        enabled: true,
        /** 环形弧与数字的第一帧延迟，让卡片先浮上来再跑数 */
        enterDelay: 220,
        /** 六张卡之间的错峰 */
        stagger: 90,
        /** 首次入场时长：数字滚动与折线绘制共用 */
        enterDuration: 1200,
        /** 后续刷新时长：只做小幅过渡，避免每 10 秒重播一次大动画 */
        updateDuration: 480
    };

    /** 三张趋势图的定义，顺序与 DOM 中卡片顺序一致 */
    const CHART_DEFS = [
        { key: 'cpu', field: 'cpuUsage', peakField: 'cpuPeak', colorVar: '--color-brand', colorFallback: '#4f6ef2', label: 'CPU' },
        { key: 'mem', field: 'memoryUsage', peakField: 'memoryPeak', colorVar: '--color-success', colorFallback: '#22c55e', label: '内存' },
        { key: 'disk', field: 'diskUsage', peakField: 'diskPeak', colorVar: '--color-warning', colorFallback: '#f59e0b', label: '磁盘' }
    ];

    // ===================== 格式化工具（移植自 helpers.js） =====================

    /**
     * 百分比格式化
     *
     * @param {number} value 数值
     * @param {number} digits 小数位
     * @returns {string} 形如 48.2%
     */
    function fmtPercent(value, digits) {
        digits = typeof digits === 'number' ? digits : 1;
        const num = Number(value);
        if (!Number.isFinite(num)) return '--';
        return num.toFixed(digits) + '%';
    }

    /**
     * 字节转 GB / MB / KB
     *
     * @param {number} bytes 字节数
     * @param {number} digits 小数位
     * @returns {string} 可读容量
     */
    function fmtBytes(bytes, digits) {
        digits = typeof digits === 'number' ? digits : 1;
        const num = Number(bytes);
        if (!Number.isFinite(num) || num < 0) return '--';
        const GB = 1024 ** 3;
        const MB = 1024 ** 2;
        const KB = 1024;
        if (num >= GB) return (num / GB).toFixed(digits) + ' GB';
        if (num >= MB) return (num / MB).toFixed(digits) + ' MB';
        return (num / KB).toFixed(digits) + ' KB';
    }

    /**
     * 运行时长转中文
     *
     * @param {number} seconds 秒数
     * @returns {string} 形如 12 天 3 小时
     */
    function fmtUptime(seconds) {
        const total = Math.floor(Number(seconds));
        if (!Number.isFinite(total) || total < 0) return '--';
        const days = Math.floor(total / 86400);
        const hours = Math.floor((total % 86400) / 3600);
        const minutes = Math.floor((total % 3600) / 60);
        if (days > 0) return days + ' 天 ' + hours + ' 小时';
        if (hours > 0) return hours + ' 小时 ' + minutes + ' 分钟';
        return minutes + ' 分钟';
    }

    /**
     * 网络速率格式化
     *
     * @param {number} bytesPerSec 每秒字节数
     * @returns {string} 形如 1.2 MB/s
     */
    function fmtRate(bytesPerSec) {
        const num = Number(bytesPerSec);
        if (!Number.isFinite(num) || num < 0) return '--';
        const KB = 1024;
        const MB = 1024 ** 2;
        if (num >= MB) return (num / MB).toFixed(1) + ' MB/s';
        return (num / KB).toFixed(1) + ' KB/s';
    }

    function pad(value) {
        return String(value).padStart(2, '0');
    }

    /**
     * 统一转 Date，非法值返回 null
     *
     * @param {*} value ISO 字符串 / 时间戳 / Date
     * @returns {Date|null} 日期对象
     */
    function toDate(value) {
        if (value === null || value === undefined || value === '') return null;
        const date = value instanceof Date ? value : new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    }

    function fmtClock(value) {
        const date = toDate(value);
        if (!date) return '';
        return pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    function fmtDayHour(value) {
        const date = toDate(value);
        if (!date) return '';
        return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    function fmtDay(value) {
        const date = toDate(value);
        if (!date) return '';
        return pad(date.getMonth() + 1) + '-' + pad(date.getDate());
    }

    function fmtMonth(value) {
        const date = toDate(value);
        if (!date) return '';
        return date.getFullYear() + '-' + pad(date.getMonth() + 1);
    }

    function fmtDateTime(iso) {
        const date = toDate(iso);
        if (!date) return '--';
        return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
            ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
    }

    function fmtInputTime(value) {
        const date = toDate(value);
        if (!date) return '';
        return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
            'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    // ===================== 页面状态 =====================

    const state = {
        summary: null,
        history: [],
        historySource: null,
        historySpan: 0,
        processes: [],
        sort: 'cpu',
        rangeKey: 'all',
        customFrom: '',
        customTo: '',
        customError: '',
        /** 是否叠加「昨日」同比基线 */
        compare: false,
        /** 最近一次告警列表，导出时用 */
        alerts: []
    };

    let cpuChart = null;
    let memChart = null;
    let diskChart = null;
    let ioChart = null;
    let netChart = null;
    let qpsChart = null;
    let latencyChart = null;
    let timer = null;
    let loadToken = 0;

    /** 各指标环当前显示的数值，刷新时从旧值补间到新值 */
    const metricValues = new Map();

    /** 已滚入视口的指标卡 / 趋势图 key */
    const revealedCards = new Set();
    const revealedCharts = new Set();

    /** 已经画过首帧的趋势图：后续刷新只做短过渡 */
    const drawnCharts = new Set();

    /** 最近一次渲染的卡片数据，滚动入场时取最新值播放动画 */
    let latestCards = [];

    /** 滚动入场回调：元素进入视口时执行一次 */
    const revealHandlers = new Map();

    /** 还没入场的元素，用于锚点跳转时的兜底检查 */
    const pendingRevealNodes = new Set();

    /**
     * 触发一次入场（幂等）
     *
     * @param {HTMLElement} node 目标元素
     */
    function triggerReveal(node) {
        if (!pendingRevealNodes.has(node)) return;
        pendingRevealNodes.delete(node);
        if (revealObserver) revealObserver.unobserve(node);
        node.classList.add('is-visible');
        const handler = revealHandlers.get(node);
        if (handler) {
            revealHandlers.delete(node);
            handler();
        }
    }

    /** 滚动入场观察器：元素露出 20% 才触发，避免刚露边就开始跑 */
    const revealObserver = typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                triggerReveal(entry.target);
            });
        }, { threshold: 0.2, rootMargin: '0px 0px -6% 0px' })
        : null;

    /**
     * 兜底：锚点跳转会跳过中间元素，滚动时把已经越过视口上沿的也补触发
     */
    function flushReveals() {
        if (!pendingRevealNodes.size) return;
        const limit = window.innerHeight * 0.94;
        Array.from(pendingRevealNodes).forEach(function (node) {
            if (node.getBoundingClientRect().top < limit) triggerReveal(node);
        });
    }

    /**
     * 注册滚动入场：进入视口后浮现，并执行回调
     *
     * @param {HTMLElement} node 目标元素
     * @param {Function} [handler] 入场时执行的一次性回调
     */
    function onReveal(node, handler) {
        node.classList.add('reveal');
        if (handler) revealHandlers.set(node, handler);
        if (!revealObserver) {
            // 不支持 IntersectionObserver 时直接显示，保证内容可用
            node.classList.add('is-visible');
            if (handler) handler();
            return;
        }
        pendingRevealNodes.add(node);
        revealObserver.observe(node);
    }

    // ===================== DOM 引用 =====================

    const el = {};

    /**
     * 初始化 DOM 引用
     */
    function cacheDom() {
        el.meta = document.getElementById('monitorMeta');
        el.metricCards = document.getElementById('metricCards');
        el.rangeTabs = document.getElementById('rangeTabs');
        el.customRange = document.getElementById('customRange');
        el.customFrom = document.getElementById('customFrom');
        el.customTo = document.getElementById('customTo');
        el.customApply = document.getElementById('customApply');
        el.rangeError = document.getElementById('rangeError');
        el.sourceHint = document.getElementById('sourceHint');
        el.cpuChart = document.getElementById('cpuChart');
        el.memChart = document.getElementById('memChart');
        el.diskChart = document.getElementById('diskChart');
        el.chartsWrap = document.querySelector('.page-monitor .monitor-charts');
        el.cpuEmpty = document.getElementById('cpuEmpty');
        el.memEmpty = document.getElementById('memEmpty');
        el.diskEmpty = document.getElementById('diskEmpty');
        el.cpuRangeLabel = document.getElementById('cpuRangeLabel');
        el.memRangeLabel = document.getElementById('memRangeLabel');
        el.diskRangeLabel = document.getElementById('diskRangeLabel');
        el.insightGrid = document.getElementById('insightGrid');
        el.processBody = document.getElementById('processBody');
        el.processTabs = document.getElementById('processTabs');
        el.refreshBtn = document.getElementById('refreshBtn');
        el.themeBtn = document.getElementById('themeBtn');

        // ---- 全量扩展区块 ----
        el.nav = document.getElementById('monitorNav');
        el.exportBtn = document.getElementById('exportBtn');
        el.compareToggle = document.getElementById('compareToggle');
        el.storageCard = document.getElementById('secStorage');
        el.serviceCard = document.getElementById('secService');
        el.storageStats = document.getElementById('storageStats');
        el.storageHint = document.getElementById('storageHint');
        el.serviceStats = document.getElementById('serviceStats');
        el.serviceHint = document.getElementById('serviceHint');
        el.endpointBody = document.getElementById('endpointBody');
        el.dependencyBody = document.getElementById('dependencyBody');
        el.hostStats = document.getElementById('hostStats');
        el.fsBody = document.getElementById('fsBody');
        el.cpuBreakdown = document.getElementById('cpuBreakdown');
        el.processStats = document.getElementById('processStats');
        el.hardwareStats = document.getElementById('hardwareStats');
        el.deviceList = document.getElementById('deviceList');
        el.alertList = document.getElementById('alertList');
        el.resolvedList = document.getElementById('resolvedList');
        el.alertHint = document.getElementById('alertHint');
        el.eventList = document.getElementById('eventList');
        el.securityStats = document.getElementById('securityStats');
        el.ioChart = document.getElementById('ioChart');
        el.netChart = document.getElementById('netChart');
        el.qpsChart = document.getElementById('qpsChart');
        el.latencyChart = document.getElementById('latencyChart');
    }

    // ===================== 指标计算 =====================

    /**
     * 按阈值判断状态：<60% 正常、60%~80% 注意、≥80% 告警
     *
     * @param {number} percent 百分比
     * @returns {string} success | warning | danger | unknown
     */
    function usageState(percent) {
        if (percent === null || percent === undefined || percent === '') return 'unknown';
        const num = Number(percent);
        if (!Number.isFinite(num)) return 'unknown';
        if (num >= 80) return 'danger';
        if (num >= 60) return 'warning';
        return 'success';
    }

    /**
     * 百分比转环弧比例（0~1）
     *
     * @param {number} percent 百分比
     * @returns {number} 弧比例
     */
    function ringArc(percent) {
        const num = Number(percent);
        if (!Number.isFinite(num)) return 0;
        return Math.min(100, Math.max(0, num)) / 100;
    }

    /**
     * 计算六张指标卡的数据
     *
     * @param {Object} summary 实时指标
     * @returns {Array} 卡片数据数组
     */
    function buildMetricCards(summary) {
        const cpuUsage = summary.cpu ? summary.cpu.usage : null;
        const memUsage = summary.memory ? summary.memory.usage : null;
        const diskUsage = summary.disk ? summary.disk.usage : null;
        const load = Array.isArray(summary.load) ? summary.load : null;
        const load1 = load ? load[0] : null;
        const coreCount = summary.cpu && summary.cpu.perCore ? summary.cpu.perCore.length : 0;
        const gpu = summary.gpu || null;
        const diskIO = summary.diskIO || null;

        const memText = summary.memory
            ? fmtBytes(summary.memory.used) + ' / ' + fmtBytes(summary.memory.total)
            : '内存信息不可用';
        const diskText = summary.disk
            ? fmtBytes(summary.disk.used) + ' / ' + fmtBytes(summary.disk.total)
            : '磁盘信息不可用';
        const swapText = (function () {
            const swap = summary.memory ? summary.memory.swap : null;
            if (!swap || !swap.total) return 'Swap 未启用';
            return 'Swap ' + fmtPercent(swap.usage) + ' · ' + fmtBytes(swap.used) + ' / ' + fmtBytes(swap.total);
        })();

        // 系统负载没有天然百分比，按「每核满载 = 100%」折算
        const loadPercent = coreCount && Number.isFinite(Number(load1)) ? Number(load1) / coreCount * 100 : null;

        const cards = [
            {
                key: 'cpu',
                title: 'CPU 使用率',
                short: 'CPU',
                percent: cpuUsage,
                line1: coreCount ? '共 ' + coreCount + ' 核 · 负载 ' + Number(load1).toFixed(2) : '核数未知',
                line2: coreCount && Number(load1) > coreCount ? '负载已超过核数，注意排队堆积' : '采样正常'
            },
            {
                key: 'memory',
                title: '内存使用率',
                short: 'MEM',
                percent: memUsage,
                line1: memText,
                line2: swapText
            },
            {
                key: 'disk',
                title: '磁盘使用率',
                short: 'DISK',
                percent: diskUsage,
                line1: diskText,
                line2: '挂载点 /'
            },
            {
                key: 'load',
                title: '系统负载',
                short: 'LOAD',
                percent: loadPercent,
                line1: load ? '1 分钟 ' + Number(load[0]).toFixed(2) : '负载信息不可用',
                line2: load ? '5 分钟 ' + Number(load[1]).toFixed(2) + ' · 15 分钟 ' + Number(load[2]).toFixed(2) : '非 Linux 平台不支持'
            },
            {
                key: 'gpu',
                title: 'GPU 使用率',
                short: 'GPU',
                percent: gpu ? gpu.util : null,
                line1: gpu ? gpu.name : 'GPU 信息不可用',
                line2: gpu
                    ? '显存 ' + Math.round(gpu.memUsedMb) + ' / ' + Math.round(gpu.memTotalMb) + ' MB · ' + Number(gpu.tempC).toFixed(0) + ' °C'
                    : '显存与温度不可用'
            },
            {
                key: 'diskio',
                title: '磁盘 IO 利用率',
                short: 'IO',
                percent: diskIO ? diskIO.util : null,
                line1: diskIO
                    ? '读 ' + Number(diskIO.readIops).toFixed(1) + ' IOPS · 写 ' + Number(diskIO.writeIops).toFixed(1) + ' IOPS'
                    : 'IOPS 信息不可用',
                line2: diskIO
                    ? '延迟 ' + Number(diskIO.awaitMs).toFixed(2) + ' ms · 队列 ' + Number(diskIO.queueDepth).toFixed(1)
                    : '延迟与队列不可用'
            }
        ];

        return cards.map(function (card) {
            const st = usageState(card.percent);
            const raw = card.percent === null || card.percent === undefined ? null : Number(card.percent);
            const capped = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : null;
            const isLoad = card.key === 'load';
            return {
                key: card.key,
                title: card.title,
                short: card.short,
                state: st,
                stateLabel: STATE_LABEL[st],
                line1: card.line1,
                line2: card.line2,
                // 动画目标值（0~100 封顶）与原始值：负载不足 1% 要保留两位小数
                value: capped,
                rawValue: raw,
                // 系统负载空闲时不足 1%，直接显示原始值；超过 100% 显示 100%+
                percentText: raw === null
                    ? '--'
                    : isLoad && raw < 1
                        ? Number(load1).toFixed(2)
                        : raw > 100 ? '100%+' : fmtPercent(capped),
                dashoffset: RING_CIRCUM * (1 - ringArc(capped))
            };
        });
    }

    // ===================== 渲染：顶部与指标卡 =====================

    /**
     * 渲染顶部元信息
     *
     * @param {Object} summary 实时指标
     */
    function renderMeta(summary) {
        const net = summary.network;
        const netText = net
            ? '↓ ' + fmtRate(net.rxBytesPerSec) + ' · ↑ ' + fmtRate(net.txBytesPerSec)
            : '网络不可用';

        el.meta.innerHTML = [
            '<span>最近采集：' + fmtDateTime(summary.at) + '</span>',
            '<span>运行时长：' + fmtUptime(summary.uptime) + '</span>',
            '<span>进程数：' + (summary.processCount != null ? summary.processCount : '--') + '</span>',
            '<span>' + netText + '</span>'
        ].join('');
    }

    // ===================== 数字补间与弧长入场 =====================

    /**
     * easeOutCubic 补间：进度先快后慢，最后一段慢慢贴近目标
     *
     * @param {number} from 起点
     * @param {number} to 终点
     * @param {number} duration 时长（毫秒），0 表示直接到位
     * @param {number} delay 延迟（毫秒）
     * @param {Function} onFrame 每帧回调，入参为当前值
     */
    function tweenNumber(from, to, duration, delay, onFrame) {
        if (!MOTION.enabled || duration <= 0) {
            onFrame(to);
            return;
        }
        let startedAt = null;
        function step(now) {
            // 起始时间在第一帧才取，延迟期间不消耗进度
            if (startedAt === null) startedAt = now;
            const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
            const eased = 1 - Math.pow(1 - progress, 3);
            onFrame(from + (to - from) * eased);
            if (progress < 1) requestAnimationFrame(step);
        }
        if (delay > 0) {
            setTimeout(function () { requestAnimationFrame(step); }, delay);
        } else {
            requestAnimationFrame(step);
        }
    }

    /**
     * 环形中心文字格式化
     *
     * @param {Object} card 卡片数据
     * @param {number} value 当前补间值
     * @returns {string} 展示文案
     */
    function ringValueText(card, value) {
        if (card.rawValue !== null && card.rawValue > 100 && value >= 99.95) return '100%+';
        if (card.key === 'load' && value < 1) return value.toFixed(2);
        return fmtPercent(value);
    }

    /**
     * 环形弧：首次从 0 弧长涨到目标值，刷新时平滑过渡
     *
     * @param {SVGCircleElement} ringValue 环形描边
     * @param {Object} card 卡片数据
     * @param {number} index 卡片序号，用于错峰
     * @param {boolean} firstRender 是否首次渲染
     */
    function animateRing(ringValue, card, index, firstRender) {
        const target = String(card.dashoffset);
        if (!firstRender) {
            ringValue.style.strokeDashoffset = target;
            return;
        }
        // 先压回 0 弧并强制一次布局，再设目标值，CSS 过渡才会真正跑起来
        ringValue.style.transition = 'none';
        ringValue.style.strokeDashoffset = String(RING_CIRCUM);
        void ringValue.getBoundingClientRect();
        ringValue.style.transition = '';
        const delay = MOTION.enabled ? MOTION.enterDelay + index * MOTION.stagger : 0;
        setTimeout(function () {
            ringValue.style.strokeDashoffset = target;
        }, delay);
    }

    /**
     * 环形中心数字：首次 0 → 目标值，刷新时旧值 → 新值
     *
     * @param {HTMLElement} node 卡片节点
     * @param {Object} card 卡片数据
     * @param {number} index 卡片序号
     * @param {boolean} firstRender 是否首次渲染
     */
    function animateMetricValue(node, card, index, firstRender) {
        const strong = node.querySelector('.monitor-ring-center strong');
        if (card.value === null) {
            strong.textContent = '--';
            metricValues.delete(card.key);
            return;
        }
        const previous = metricValues.get(card.key);
        const from = firstRender || previous === undefined ? 0 : previous;
        const duration = MOTION.enabled ? (firstRender ? MOTION.enterDuration : MOTION.updateDuration) : 0;
        const delay = firstRender ? MOTION.enterDelay + index * MOTION.stagger : 0;
        tweenNumber(from, card.value, duration, delay, function (current) {
            strong.textContent = ringValueText(card, current);
            metricValues.set(card.key, current);
        });
    }

    /**
     * 指标卡未入场时的静止状态：环压到 0 弧，数字显示 0
     *
     * @param {HTMLElement} node 卡片节点
     * @param {SVGCircleElement} ringValue 环形描边
     * @param {Object} card 卡片数据
     */
    function resetMetricCard(node, ringValue, card) {
        ringValue.style.transition = 'none';
        ringValue.style.strokeDashoffset = String(RING_CIRCUM);
        void ringValue.getBoundingClientRect();
        ringValue.style.transition = '';
        node.querySelector('.monitor-ring-center strong').textContent =
            card.value === null ? '--' : ringValueText(card, 0);
    }

    /**
     * 指标卡滚动入场：卡片浮现后，环形弧与数字一起从 0 跑到目标值
     *
     * @param {HTMLElement} node 卡片节点
     * @param {number} index 卡片序号
     */
    function registerCardReveal(node, index) {
        onReveal(node, function () {
            const card = latestCards[index];
            if (!card) return;
            revealedCards.add(card.key);
            const ringValue = node.querySelector('.monitor-ring-value');
            animateRing(ringValue, card, index, true);
            animateMetricValue(node, card, index, true);
        });
    }

    /**
     * 渲染六张指标环卡（首次创建节点并注册滚动入场，之后只更新内容）
     *
     * @param {Array} cards 卡片数据
     */
    function renderMetricCards(cards) {
        const firstRender = el.metricCards.children.length === 0;
        latestCards = cards;

        cards.forEach(function (card, index) {
            let node;

            if (firstRender) {
                const article = document.createElement('article');
                article.className = 'monitor-metric';
                article.innerHTML =
                    '<div class="monitor-ring">' +
                        '<svg class="monitor-ring-svg" viewBox="0 0 100 100" role="img">' +
                            '<circle class="monitor-ring-track" cx="50" cy="50" r="' + RING_RADIUS + '"></circle>' +
                            '<circle class="monitor-ring-value" cx="50" cy="50" r="' + RING_RADIUS + '"></circle>' +
                        '</svg>' +
                        '<div class="monitor-ring-center"><strong></strong><span></span></div>' +
                    '</div>' +
                    '<div class="monitor-metric-body">' +
                        '<div class="monitor-metric-head">' +
                            '<span class="monitor-metric-title"></span>' +
                            '<span class="monitor-state"></span>' +
                        '</div>' +
                        '<p class="monitor-metric-main"></p>' +
                        '<p class="monitor-metric-sub"></p>' +
                    '</div>';
                el.metricCards.appendChild(article);
                node = article;
                registerCardReveal(article, index);
            } else {
                node = el.metricCards.children[index];
            }

            // 用 classList 切状态色，避免重写 className 把 reveal / is-visible 抹掉
            node.classList.remove('is-success', 'is-warning', 'is-danger', 'is-unknown');
            node.classList.add('is-' + card.state);
            // 点击卡片下钻到对应明细区块
            node.dataset.drill = card.key === 'disk' || card.key === 'diskio'
                ? 'secStorage'
                : card.key === 'gpu' ? 'secHardware' : 'secHost';
            node.title = '点击查看明细';
            node.querySelector('.monitor-ring-svg').setAttribute('aria-label', card.title + ' ' + card.percentText + '，' + card.stateLabel);

            const ringValue = node.querySelector('.monitor-ring-value');
            ringValue.style.strokeDasharray = String(RING_CIRCUM);

            if (revealedCards.has(card.key)) {
                // 已入场：刷新时从旧值平滑过渡到新值
                animateRing(ringValue, card, index, false);
                animateMetricValue(node, card, index, false);
            } else if (firstRender) {
                // 还没滚到：先停在 0 起点，等滚动入场再从 0 跑
                resetMetricCard(node, ringValue, card);
            }

            node.querySelector('.monitor-ring-center span').textContent = card.short;
            node.querySelector('.monitor-metric-title').textContent = card.title;
            node.querySelector('.monitor-state').textContent = card.stateLabel;
            node.querySelector('.monitor-metric-main').textContent = card.line1;
            node.querySelector('.monitor-metric-sub').textContent = card.line2;
        });
    }

    // ===================== 时间范围 =====================

    /**
     * 渲染时间范围切换按钮组
     */
    function renderRangeTabs() {
        const html = RANGE_PRESETS.map(function (preset) {
            return '<button type="button" class="monitor-tab" data-key="' + preset.key + '">' + preset.label + '</button>';
        }).join('') + '<button type="button" class="monitor-tab" data-key="custom">自定义</button>';
        el.rangeTabs.innerHTML = html;
    }

    /**
     * 同步时间范围按钮的选中态与自定义输入区显隐
     */
    function syncRangeUI() {
        el.rangeTabs.querySelectorAll('.monitor-tab').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.key === state.rangeKey);
        });
        el.customRange.hidden = state.rangeKey !== 'custom';
        el.rangeError.textContent = state.customError;
    }

    /**
     * 解析当前选择的时间窗口
     *
     * @returns {{from:number,to:number}|null} 时间窗口，无效返回 null
     */
    function resolveRange() {
        if (state.rangeKey === 'all') return { from: 0, to: Date.now() };
        if (state.rangeKey === 'custom') {
            const from = state.customFrom ? new Date(state.customFrom).getTime() : null;
            const to = state.customTo ? new Date(state.customTo).getTime() : null;
            if (from === null || to === null || !Number.isFinite(from) || !Number.isFinite(to) || from >= to) return null;
            return { from: from, to: to };
        }
        const preset = RANGE_PRESETS.find(function (item) { return item.key === state.rangeKey; }) || RANGE_PRESETS[0];
        const to = Date.now();
        return { from: to - preset.ms, to: to };
    }

    /**
     * 图表标题右侧的时间范围描述
     *
     * @returns {string} 描述文案
     */
    function rangeLabel() {
        if (state.rangeKey === 'all') return '上线至今';
        if (state.rangeKey === 'custom') {
            if (!state.customFrom || !state.customTo) return '自定义时间段';
            return state.customFrom.replace('T', ' ') + ' ~ ' + state.customTo.replace('T', ' ');
        }
        const preset = RANGE_PRESETS.find(function (item) { return item.key === state.rangeKey; });
        return preset ? '最近 ' + preset.label : '';
    }

    /**
     * 提示当前曲线的数据来源
     *
     * @returns {string} 来源文案
     */
    function sourceLabel() {
        const source = state.historySource;
        if (!source) return '';
        if (source.db > 0 && source.sysstat > 0) return '10 秒采样 + sysstat 历史';
        if (source.sysstat > 0) return 'sysstat 历史（10 分钟粒度）';
        if (source.db > 0) return '10 秒采样';
        return '';
    }

    // ===================== 图表 =====================

    /**
     * 读取 CSS 变量值
     *
     * @param {string} name 变量名
     * @param {string} fallback 兜底值
     * @returns {string} 变量值
     */
    function cssVar(name, fallback) {
        const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return value || fallback;
    }

    /**
     * X 轴刻度格式随跨度变化
     *
     * @param {number} spanMs 时间跨度
     * @returns {Function} 格式化函数
     */
    function axisFormatter(spanMs) {
        if (spanMs <= 36 * 3600 * 1000) return function (value) { return fmtClock(value); };
        if (spanMs <= 7 * 24 * 3600 * 1000) return function (value) { return fmtDayHour(value); };
        if (spanMs <= 90 * 24 * 3600 * 1000) return function (value) { return fmtDay(value); };
        return function (value) { return fmtMonth(value); };
    }

    /**
     * Y 轴上限跟随当前区间峰值，留 15% 余量后向上取整刻度
     *
     * @param {number} peak 峰值
     * @returns {number|null} 轴上限
     */
    function niceAxisMax(peak) {
        if (!Number.isFinite(peak) || peak <= 0) return null;
        const target = Math.min(100, peak * 1.15);
        const step = target <= 10 ? 2 : target <= 30 ? 5 : target <= 60 ? 10 : 20;
        return Math.min(100, Math.ceil(target / step) * step);
    }

    function clampPercent(value) {
        return Math.min(100, Math.max(0, value));
    }

    /**
     * 最小二乘线性回归：横轴按「天」计，slope 就是每天上涨的百分点数
     *
     * @param {Array} data [[时间, 数值], ...]
     * @returns {Object|null} 回归模型
     */
    function regression(data) {
        if (data.length < 2) return null;
        const dayMs = 24 * 3600 * 1000;
        const t0 = data[0][0];
        const n = data.length;
        let sumX = 0;
        let sumY = 0;
        let sumXY = 0;
        let sumXX = 0;
        for (let i = 0; i < n; i += 1) {
            const x = (data[i][0] - t0) / dayMs;
            const y = Number(data[i][1]);
            sumX += x;
            sumY += y;
            sumXY += x * y;
            sumXX += x * x;
        }
        const denom = n * sumXX - sumX * sumX;
        if (!denom) return null;
        const slope = (n * sumXY - sumX * sumY) / denom;
        const intercept = (sumY - slope * sumX) / n;
        const lastX = (data[n - 1][0] - t0) / dayMs;
        return { t0: t0, dayMs: dayMs, slope: slope, intercept: intercept, lastX: lastX };
    }

    /**
     * 把一段曲线拆成均值点 / 峰值点 / 趋势线，图表与预测面板共用
     *
     * @param {Array} points 历史采样
     * @param {string} field 均值字段
     * @param {string} peakField 峰值字段
     * @returns {Object} 统计结果
     */
    function seriesStats(points, field, peakField) {
        const data = [];
        const peakData = [];
        for (let i = 0; i < points.length; i += 1) {
            const point = points[i];
            const time = Date.parse(point.at);
            const value = Number(point[field]);
            if (!Number.isFinite(time) || point[field] === null || point[field] === undefined || !Number.isFinite(value)) continue;
            data.push([time, value]);
            const peak = Number(point[peakField]);
            // 缺失峰值字段时只画均值线，不虚构峰值
            if (peakField && point[peakField] !== null && point[peakField] !== undefined && Number.isFinite(peak)) {
                peakData.push([time, peak]);
            }
        }
        const avg = data.length ? data.reduce(function (acc, item) { return acc + item[1]; }, 0) / data.length : null;
        const peak = peakData.length
            ? peakData.reduce(function (acc, item) { return Math.max(acc, item[1]); }, 0)
            : (data.length ? data.reduce(function (acc, item) { return Math.max(acc, item[1]); }, 0) : null);
        const current = data.length ? data[data.length - 1][1] : null;
        const model = regression(data);
        const trend = model
            ? [
                [model.t0, clampPercent(model.intercept)],
                [model.t0 + model.lastX * model.dayMs, clampPercent(model.intercept + model.slope * model.lastX)]
            ]
            : [];
        return {
            data: data,
            peakData: peakData,
            avg: avg,
            peak: peak,
            current: current,
            slope: model ? model.slope : null,
            trend: trend
        };
    }

    /**
     * 移动平均：对相邻 N 个点取均值，抹掉单点抖动
     *
     * @param {Array} data 原始点
     * @param {number} window 窗口大小
     * @returns {Array} 平滑后的点
     */
    function movingAverage(data, window) {
        if (window <= 1 || data.length < 3) return data;
        const half = Math.floor(window / 2);
        const result = [];
        for (let i = 0; i < data.length; i += 1) {
            const start = Math.max(0, i - half);
            const end = Math.min(data.length - 1, i + half);
            let sum = 0;
            for (let j = start; j <= end; j += 1) sum += data[j][1];
            result.push([data[i][0], Number((sum / (end - start + 1)).toFixed(1))]);
        }
        return result;
    }

    /**
     * 抽稀：按步长均匀采样，保留首尾点
     * 统计值仍用全量数据计算，这里只影响画线
     *
     * @param {Array} data 原始点
     * @param {number} maxPoints 最大保留点数
     * @returns {Array} 抽稀后的点
     */
    function downsample(data, maxPoints) {
        if (data.length <= maxPoints) return data;
        const step = Math.ceil(data.length / maxPoints);
        const result = [];
        for (let i = 0; i < data.length; i += step) result.push(data[i]);
        if (result[result.length - 1] !== data[data.length - 1]) result.push(data[data.length - 1]);
        return result;
    }

    /**
     * 平滑窗口按点数自适应：目标把曲线压到 60 段左右
     *
     * @returns {number} 窗口大小
     */
    function smoothWindow() {
        return Math.min(24, Math.max(3, Math.round((state.history.length || 0) / 60)));
    }

    /**
     * 构建单张趋势图配置
     *
     * @param {Array} points 历史采样
     * @param {string} field 均值字段
     * @param {string} peakField 峰值字段
     * @param {string} color 主色
     * @param {string} label 系列名
     * @param {string} trendColor 趋势线颜色
     * @param {string} mutedColor 弱化色
     * @param {string} motion 动画模式：enter 入场 / update 数据刷新 / none 不播
     * @returns {Object} ECharts option
     */
    function buildOption(points, field, peakField, color, label, trendColor, mutedColor, motion) {
        const stats = seriesStats(points, field, peakField);
        const smoothData = movingAverage(stats.data, smoothWindow());
        const visibleMax = Math.max(stats.peak || 0, stats.avg || 0);
        const yMax = stats.data.length ? (niceAxisMax(visibleMax) || 100) : 100;

        // 画线前抽稀，统计值不受影响
        const drawData = downsample(stats.data, MAX_CHART_POINTS);
        const drawSmooth = downsample(smoothData, MAX_CHART_POINTS);
        const drawPeak = downsample(stats.peakData, MAX_CHART_POINTS);

        const series = [
            {
                name: '原始',
                type: 'line',
                smooth: false,
                symbol: 'none',
                connectNulls: true,
                lineStyle: { width: 1, color: mutedColor, opacity: 0.55 },
                itemStyle: { color: mutedColor },
                data: drawData,
                z: 1
            },
            {
                name: '平滑',
                type: 'line',
                smooth: false,
                symbol: 'none',
                connectNulls: true,
                lineStyle: { width: 2.5, color: color },
                itemStyle: { color: color },
                areaStyle: { color: color, opacity: 0.14 },
                data: drawSmooth,
                z: 3
            }
        ];

        if (stats.peakData.length) {
            series.push({
                name: '峰值',
                type: 'line',
                smooth: false,
                symbol: 'none',
                connectNulls: true,
                lineStyle: { width: 1, color: color, type: [3, 3], opacity: 0.8 },
                itemStyle: { color: color },
                data: drawPeak,
                z: 2
            });
        }

        if (stats.trend.length) {
            series.push({
                name: '趋势',
                type: 'line',
                smooth: false,
                symbol: 'none',
                lineStyle: { width: 2, color: trendColor, type: [8, 6] },
                itemStyle: { color: trendColor },
                data: stats.trend,
                z: 4
            });
        }

        // 对比昨日：把同一时段前一天的值叠成一条虚线
        if (state.compare) {
            const base = yesterdaySeries(downsample(stats.data, MAX_CHART_POINTS));
            if (base.length) {
                series.push({
                    name: '昨日',
                    type: 'line',
                    smooth: false,
                    symbol: 'none',
                    connectNulls: true,
                    lineStyle: { width: 1.5, color: mutedColor, type: [4, 4], opacity: 0.85 },
                    itemStyle: { color: mutedColor },
                    data: base,
                    z: 1
                });
            }
        }

        // 入场时四层曲线依此错峰铺开，后续刷新不再错峰
        const entering = motion === 'enter';
        const animated = motion !== 'none';
        const seriesWithDelay = series.map(function (item, index) {
            return Object.assign({}, item, {
                animationDelay: entering && MOTION.enabled ? 120 + index * MOTION.stagger : 0
            });
        });

        return {
            animation: animated,
            // 首次入场用较长时长 + 强 ease-out（先快后慢），刷新只做短过渡
            animationDuration: animated ? (entering ? MOTION.enterDuration : MOTION.updateDuration) : 0,
            animationEasing: entering ? 'quarticOut' : 'cubicOut',
            animationDurationUpdate: animated ? MOTION.updateDuration : 0,
            animationEasingUpdate: 'cubicOut',
            legend: {
                right: 0,
                top: 0,
                icon: 'roundRect',
                itemWidth: 16,
                itemHeight: 2,
                itemGap: 14,
                textStyle: { color: cssVar('--color-text-muted', '#6b7280'), fontSize: 11 },
                selected: { 原始: false },
                data: seriesWithDelay.map(function (item) { return item.name; })
            },
            tooltip: {
                trigger: 'axis',
                valueFormatter: function (value) {
                    return value === null || value === undefined ? '--' : value + '%';
                }
            },
            grid: { left: 48, right: 18, top: 30, bottom: 28 },
            xAxis: {
                type: 'time',
                boundaryGap: false,
                axisLine: { lineStyle: { color: cssVar('--color-border', '#e5e7eb') } },
                axisLabel: {
                    formatter: axisFormatter(state.historySpan),
                    hideOverlap: true,
                    color: cssVar('--color-text-faint', '#9ca3af'),
                    fontSize: 11
                },
                splitLine: { show: false }
            },
            yAxis: {
                type: 'value',
                min: 0,
                max: yMax,
                axisLabel: {
                    formatter: '{value}%',
                    color: cssVar('--color-text-faint', '#9ca3af'),
                    fontSize: 11
                },
                splitLine: { lineStyle: { color: cssVar('--color-border-subtle', '#f1f5f9') } }
            },
            series: seriesWithDelay
        };
    }

    // ===================== 扩展指标：通用渲染工具 =====================

    /** 10 分钟采样：一天 144 个点，「对比昨日」按此偏移取值 */
    const POINTS_PER_DAY = 144;

    /**
     * 从历史采样中抽取某个字段的时间序列
     *
     * @param {Array} points 历史采样
     * @param {string} field 字段名
     * @returns {Array} [[时间, 数值], ...]
     */
    function seriesOf(points, field) {
        const data = [];
        for (let i = 0; i < points.length; i += 1) {
            const point = points[i];
            const time = Date.parse(point.at);
            const value = Number(point[field]);
            if (!Number.isFinite(time) || point[field] === null || point[field] === undefined || !Number.isFinite(value)) continue;
            data.push([time, value]);
        }
        return data;
    }

    /**
     * 昨日基线：把序列整体后移一天的取值，用于同比对照
     *
     * @param {Array} data 当前序列
     * @returns {Array} 基线序列
     */
    function yesterdaySeries(data) {
        if (data.length <= POINTS_PER_DAY) return [];
        const result = [];
        for (let i = POINTS_PER_DAY; i < data.length; i += 1) {
            result.push([data[i][0], data[i - POINTS_PER_DAY][1]]);
        }
        return result;
    }

    /**
     * 单个读数格
     *
     * @param {Object} item { label, value, sub, state }
     * @returns {string} HTML
     */
    function statTile(item) {
        return '<div class="monitor-stat' + (item.state ? ' is-' + item.state : '') + '">' +
            '<span class="monitor-stat-label">' + item.label + '</span>' +
            '<span class="monitor-stat-value">' + item.value + '</span>' +
            (item.sub ? '<span class="monitor-stat-sub">' + item.sub + '</span>' : '') +
        '</div>';
    }

    /**
     * 渲染一组读数
     *
     * @param {HTMLElement} container 容器
     * @param {Array} items 读数列表
     */
    function renderStats(container, items) {
        if (!container) return;
        container.innerHTML = items.map(statTile).join('');
    }

    /**
     * 构建多序列趋势图（支持双 Y 轴、可选昨日基线）
     *
     * @param {Object} cfg 图表配置
     * @param {string} motion 动画模式：enter / update / none
     * @returns {Object} ECharts option
     */
    function buildTrendOption(cfg, motion) {
        const entering = motion === 'enter';
        const animated = motion !== 'none';
        const series = [];

        cfg.series.forEach(function (def) {
            const raw = seriesOf(state.history, def.field);
            // 先做移动平均再看图，抹掉单点抖动
            const data = downsample(movingAverage(raw, 12), MAX_CHART_POINTS);
            const item = {
                name: def.name,
                type: 'line',
                smooth: true,
                symbol: 'none',
                connectNulls: true,
                yAxisIndex: def.axis || 0,
                lineStyle: {
                    width: def.width || 2,
                    color: cssVar(def.color, def.fallback),
                    type: def.dashed ? [5, 4] : 'solid'
                },
                itemStyle: { color: cssVar(def.color, def.fallback) },
                data: data,
                animationDelay: entering && MOTION.enabled ? 120 + series.length * MOTION.stagger : 0,
                z: 3
            };
            if (def.area) item.areaStyle = { color: cssVar(def.color, def.fallback), opacity: 0.12 };
            series.push(item);
        });

        if (cfg.baseline && state.compare) {
            const base = yesterdaySeries(downsample(seriesOf(state.history, cfg.series[0].field), MAX_CHART_POINTS));
            if (base.length) {
                series.push({
                    name: '昨日',
                    type: 'line',
                    smooth: true,
                    symbol: 'none',
                    connectNulls: true,
                    lineStyle: { width: 1.5, color: cssVar('--color-text-faint', '#9ca3af'), type: [4, 4] },
                    itemStyle: { color: cssVar('--color-text-faint', '#9ca3af') },
                    data: base,
                    z: 1
                });
            }
        }

        const yAxis = (cfg.yAxis || [{}]).map(function (axis, index) {
            return {
                type: 'value',
                name: axis.name || '',
                min: 0,
                axisLabel: {
                    formatter: axis.formatter || '{value}',
                    color: cssVar('--color-text-faint', '#9ca3af'),
                    fontSize: 11
                },
                nameTextStyle: { color: cssVar('--color-text-faint', '#9ca3af'), fontSize: 10 },
                splitLine: index === 0
                    ? { lineStyle: { color: cssVar('--color-border-subtle', '#f1f5f9') } }
                    : { show: false }
            };
        });

        return {
            animation: animated,
            animationDuration: animated ? (entering ? MOTION.enterDuration : MOTION.updateDuration) : 0,
            animationEasing: entering ? 'quarticOut' : 'cubicOut',
            animationDurationUpdate: animated ? MOTION.updateDuration : 0,
            animationEasingUpdate: 'cubicOut',
            legend: {
                right: 0,
                top: 0,
                icon: 'roundRect',
                itemWidth: 14,
                itemHeight: 2,
                itemGap: 12,
                textStyle: { color: cssVar('--color-text-muted', '#6b7280'), fontSize: 11 }
            },
            tooltip: {
                trigger: 'axis',
                axisPointer: { type: 'line' },
                valueFormatter: cfg.valueFormatter || undefined
            },
            grid: { left: 46, right: yAxis.length > 1 ? 54 : 16, top: 36, bottom: 26 },
            xAxis: {
                type: 'time',
                boundaryGap: false,
                axisLine: { lineStyle: { color: cssVar('--color-border', '#e5e7eb') } },
                axisLabel: {
                    formatter: axisFormatter(state.historySpan),
                    hideOverlap: true,
                    color: cssVar('--color-text-faint', '#9ca3af'),
                    fontSize: 11
                },
                splitLine: { show: false }
            },
            yAxis: yAxis,
            series: series
        };
    }

    /** 磁盘 I/O 图：IOPS 与平均延迟 */
    const IO_CFG = {
        series: [
            { name: '读 IOPS', field: 'diskReadIops', color: '--color-brand', fallback: '#4f6ef2', axis: 0 },
            { name: '写 IOPS', field: 'diskWriteIops', color: '--color-success', fallback: '#22c55e', axis: 0 },
            { name: '平均延迟', field: 'diskAwait', color: '--color-warning', fallback: '#f59e0b', axis: 1, dashed: true }
        ],
        yAxis: [
            { name: 'IOPS', formatter: '{value}' },
            { name: 'ms', formatter: '{value} ms' }
        ]
    };

    /** 网络图：流量与丢包率 */
    const NET_CFG = {
        series: [
            { name: '接收', field: 'netRxKb', color: '--color-brand', fallback: '#4f6ef2', axis: 0, area: true },
            { name: '发送', field: 'netTxKb', color: '--color-success', fallback: '#22c55e', axis: 0 },
            { name: '丢包率', field: 'lossRate', color: '--color-danger', fallback: '#ef4444', axis: 1, dashed: true }
        ],
        yAxis: [
            { name: 'KB/s', formatter: '{value}' },
            { name: '%', formatter: '{value}%' }
        ]
    };

    /** QPS 与错误率 */
    const QPS_CFG = {
        series: [
            { name: 'QPS', field: 'qps', color: '--color-brand', fallback: '#4f6ef2', axis: 0, area: true },
            { name: '错误率', field: 'errorRate', color: '--color-danger', fallback: '#ef4444', axis: 1, dashed: true }
        ],
        yAxis: [
            { name: 'req/s', formatter: '{value}' },
            { name: '%', formatter: '{value}%' }
        ],
        baseline: true
    };

    /** 响应时间分位 */
    const LATENCY_CFG = {
        series: [
            { name: 'P50', field: 'latencyP50', color: '--color-success', fallback: '#22c55e', axis: 0 },
            { name: 'P95', field: 'latencyP95', color: '--color-warning', fallback: '#f59e0b', axis: 0 },
            { name: 'P99', field: 'latencyP99', color: '--color-danger', fallback: '#ef4444', axis: 0, dashed: true }
        ],
        yAxis: [{ name: 'ms', formatter: '{value} ms' }]
    };

    /**
     * 初始化并按需绘制图表
     *
     * @param {Object} instance 现有实例
     * @param {HTMLElement} container 容器
     * @param {Object} option 配置
     * @param {boolean} notMerge 是否整份重建
     * @returns {Object} 图表实例
     */
    function drawChart(instance, container, option, notMerge) {
        if (!container) return instance;
        if (!instance) instance = echarts.init(container);
        instance.setOption(option, notMerge);
        return instance;
    }

    /**
     * 把所有已创建的图表连成一组：鼠标移到任意图上，其余图同步显示十字线
     */
    function linkCharts() {
        if (typeof echarts.connect !== 'function') return;
        const list = [cpuChart, memChart, diskChart, ioChart, netChart, qpsChart, latencyChart].filter(Boolean);
        if (list.length < 2) return;
        list.forEach(function (chart) { chart.group = 'monitor'; });
        if (typeof echarts.disconnect === 'function') echarts.disconnect('monitor');
        echarts.connect('monitor');
    }

    // ===================== 扩展区块渲染 =====================

    /**
     * 绘制磁盘与网络两张图（区块未滚入视口时不画）
     *
     * @param {string} [motion] 强制动画模式
     */
    function renderStorageCharts(motion) {
        if (typeof echarts === 'undefined' || !revealedCharts.has('storage')) return;

        let ioMotion = motion;
        if (ioMotion !== 'none' && ioMotion !== 'enter') ioMotion = drawnCharts.has('io') ? 'update' : 'enter';
        ioChart = drawChart(ioChart, el.ioChart, buildTrendOption(IO_CFG, ioMotion), ioMotion !== 'update');
        drawnCharts.add('io');

        let netMotion = motion;
        if (netMotion !== 'none' && netMotion !== 'enter') netMotion = drawnCharts.has('net') ? 'update' : 'enter';
        netChart = drawChart(netChart, el.netChart, buildTrendOption(NET_CFG, netMotion), netMotion !== 'update');
        drawnCharts.add('net');

        linkCharts();
    }

    /**
     * 绘制服务健康两张图（区块未滚入视口时不画）
     *
     * @param {string} [motion] 强制动画模式
     */
    function renderServiceCharts(motion) {
        if (typeof echarts === 'undefined' || !revealedCharts.has('service')) return;

        let qpsMotion = motion;
        if (qpsMotion !== 'none' && qpsMotion !== 'enter') qpsMotion = drawnCharts.has('qps') ? 'update' : 'enter';
        qpsChart = drawChart(qpsChart, el.qpsChart, buildTrendOption(QPS_CFG, qpsMotion), qpsMotion !== 'update');
        drawnCharts.add('qps');

        let latencyMotion = motion;
        if (latencyMotion !== 'none' && latencyMotion !== 'enter') latencyMotion = drawnCharts.has('latency') ? 'update' : 'enter';
        latencyChart = drawChart(latencyChart, el.latencyChart, buildTrendOption(LATENCY_CFG, latencyMotion), latencyMotion !== 'update');
        drawnCharts.add('latency');

        linkCharts();
    }

    /**
     * 渲染磁盘与网络区块
     *
     * @param {Object} summary 实时指标
     */
    function renderStorage(summary) {
        const io = summary.diskIO;
        const net = summary.network;

        renderStats(el.storageStats, [
            { label: '读 IOPS', value: String(io.readIops), sub: io.readMb.toFixed(1) + ' MB/s' },
            { label: '写 IOPS', value: String(io.writeIops), sub: io.writeMb.toFixed(1) + ' MB/s' },
            {
                label: '平均延迟',
                value: io.awaitMs.toFixed(1) + ' ms',
                sub: '队列深度 ' + io.queueDepth,
                state: io.awaitMs >= 20 ? 'danger' : io.awaitMs >= 10 ? 'warning' : 'success'
            },
            {
                label: '磁盘利用率',
                value: io.util.toFixed(1) + '%',
                sub: 'iowait ' + summary.cpu.iowait.toFixed(1) + '%',
                state: io.util >= 85 ? 'danger' : io.util >= 70 ? 'warning' : 'success'
            },
            {
                label: '网络丢包',
                value: net.lossRate.toFixed(2) + '%',
                sub: '错误包 ' + net.errorRate.toFixed(3) + '% · 重传 ' + net.retrans.toFixed(2) + '%',
                state: net.lossRate >= 0.8 || net.retrans >= 0.5 ? 'warning' : 'success'
            },
            {
                label: '网络延迟',
                value: net.rttMs.toFixed(1) + ' ms',
                sub: 'DNS 解析 ' + net.dnsMs.toFixed(1) + ' ms',
                state: net.rttMs >= 50 ? 'warning' : 'success'
            },
            { label: '带宽利用率', value: net.bandwidthUtil.toFixed(1) + '%', sub: '上下行合计' },
            {
                label: 'TCP 连接',
                value: String(net.tcp.established),
                sub: 'TIME_WAIT ' + net.tcp.timeWait + ' · CLOSE_WAIT ' + net.tcp.closeWait
            }
        ]);

        el.storageHint.textContent = '阈值：iowait 10% · 延迟 20ms';
        renderStorageCharts(null);
    }

    /**
     * 渲染服务健康区块（含端点健康表）
     *
     * @param {Object} summary 实时指标
     */
    function renderService(summary) {
        const svc = summary.service;

        renderStats(el.serviceStats, [
            { label: 'QPS', value: String(svc.qps), sub: '最近 5 分钟均值' },
            { label: 'P50 延迟', value: svc.p50.toFixed(1) + ' ms', sub: '一半请求快于该值', state: 'success' },
            {
                label: 'P95 延迟',
                value: svc.p95.toFixed(1) + ' ms',
                sub: '95% 请求快于该值',
                state: svc.p95 >= 300 ? 'warning' : 'success'
            },
            {
                label: 'P99 延迟',
                value: svc.p99.toFixed(1) + ' ms',
                sub: '长尾请求',
                state: svc.p99 >= 600 ? 'warning' : 'success'
            },
            {
                label: '错误率',
                value: svc.errorRate.toFixed(2) + '%',
                sub: 'HTTP 5xx 占比',
                state: svc.errorRate >= 1 ? 'danger' : 'success'
            },
            {
                label: 'Apdex',
                value: svc.apdex.toFixed(3),
                sub: '1.0 为最佳',
                state: svc.apdex >= 0.94 ? 'success' : svc.apdex >= 0.85 ? 'warning' : 'danger'
            }
        ]);

        el.serviceHint.textContent = '健康检查 30 秒一次 · 证书剩余 ≤30 天告警';

        el.endpointBody.innerHTML = summary.endpoints.map(function (item) {
            const ok = item.status >= 200 && item.status < 400;
            const certState = item.certDaysLeft <= 7 ? 'is-danger' : item.certDaysLeft <= 30 ? 'is-warning' : 'is-success';
            return '<tr>' +
                '<td class="monitor-process-name">' + item.name + '</td>' +
                '<td><span class="monitor-badge ' + (ok ? 'is-success' : 'is-danger') + '">' + (ok ? '200 OK' : item.status) + '</span></td>' +
                '<td class="monitor-num">' + item.latencyMs + ' ms</td>' +
                '<td><span class="monitor-badge ' + certState + '">' + item.certDaysLeft + ' 天</span></td>' +
            '</tr>';
        }).join('');

        el.dependencyBody.innerHTML = (summary.dependencies || []).map(function (dep) {
            const state = dep.status === 'ok' ? 'is-success' : dep.status === 'warning' ? 'is-warning' : 'is-danger';
            const label = dep.status === 'ok' ? '正常' : dep.status === 'warning' ? '注意' : '异常';
            return '<tr>' +
                '<td class="monitor-process-name">' + dep.name + '</td>' +
                '<td class="monitor-cell-num">' + dep.metrics + '</td>' +
                '<td><span class="monitor-badge ' + state + '">' + label + '</span></td>' +
            '</tr>';
        }).join('');

        renderServiceCharts(null);
    }

    /**
     * 渲染主机细节区块
     *
     * @param {Object} summary 实时指标
     */
    function renderHost(summary) {
        const cpu = summary.cpu;
        const mem = summary.memory;
        const proc = summary.processes || {};
        const logs = summary.logs || { errorsLastHour: 0, warningsLastHour: 0 };

        renderStats(el.hostStats, [
            { label: 'CPU 用户态', value: cpu.user.toFixed(1) + '%', sub: 'user' },
            { label: 'CPU 系统态', value: cpu.sys.toFixed(1) + '%', sub: 'sys' },
            {
                label: 'CPU 等待 I/O',
                value: cpu.iowait.toFixed(1) + '%',
                sub: 'iowait',
                state: cpu.iowait >= 10 ? 'warning' : 'success'
            },
            { label: 'CPU 被抢占', value: cpu.steal.toFixed(1) + '%', sub: 'steal' },
            {
                label: 'CPU 温度',
                value: cpu.temperature.toFixed(1) + '°C',
                sub: cpu.frequencyMhz + ' MHz',
                state: cpu.temperature >= 80 ? 'danger' : cpu.temperature >= 70 ? 'warning' : 'success'
            },
            {
                label: '运行队列',
                value: String(cpu.runQueue),
                sub: '等待调度的任务',
                state: cpu.runQueue >= 8 ? 'warning' : 'success'
            },
            { label: '上下文切换', value: Math.round(cpu.contextSwitches / 1000) + 'k/s', sub: '每秒次数' },
            { label: '可用内存', value: fmtBytes(mem.available), sub: 'cached ' + fmtBytes(mem.cached) },
            {
                label: 'OOM 次数',
                value: String(mem.oomCount),
                sub: '累计',
                state: mem.oomCount > 0 ? 'warning' : 'success'
            },
            {
                label: 'Swap 换入/换出',
                value: mem.swapInKbPerSec.toFixed(1) + ' / ' + mem.swapOutKbPerSec.toFixed(1) + ' KB/s',
                sub: 'swap in / out',
                state: mem.swapInKbPerSec + mem.swapOutKbPerSec >= 60 ? 'warning' : 'success'
            },
            {
                label: '系统日志',
                value: logs.errorsLastHour + ' 错误',
                sub: '近 1 小时 · 警告 ' + logs.warningsLastHour + ' 条',
                state: logs.errorsLastHour >= 5 ? 'warning' : 'success'
            }
        ]);

        // CPU 时间构成：剩余宽度即 idle
        const parts = [
            { label: 'user', value: cpu.user, color: 'var(--color-brand)' },
            { label: 'sys', value: cpu.sys, color: 'var(--color-success)' },
            { label: 'iowait', value: cpu.iowait, color: 'var(--color-warning)' },
            { label: 'steal', value: cpu.steal, color: 'var(--color-danger)' }
        ];
        el.cpuBreakdown.innerHTML =
            '<div class="monitor-stack">' +
                parts.map(function (part) {
                    return '<span class="monitor-stack-seg" style="width:' + part.value.toFixed(2) + '%;background:' + part.color + '"></span>';
                }).join('') +
            '</div>' +
            '<div class="monitor-stack-legend">' +
                parts.map(function (part) {
                    return '<span><i style="background:' + part.color + '"></i>' + part.label + ' ' + part.value.toFixed(1) + '%</span>';
                }).join('') +
                '<span><i style="background:var(--color-surface-sunken)"></i>idle 剩余</span>' +
            '</div>';

        el.fsBody.innerHTML = summary.filesystems.map(function (fs) {
            const usageState = fs.usage >= 90 ? 'is-danger' : fs.usage >= 80 ? 'is-warning' : '';
            const inodeState = fs.inodeUsage >= 80 ? 'is-warning' : '';
            return '<tr>' +
                '<td class="monitor-process-name">' + fs.mount + '</td>' +
                '<td><div class="monitor-cell-main">' +
                    '<span class="monitor-bar ' + usageState + '"><i style="width:' + fs.usage.toFixed(1) + '%"></i></span>' +
                    '<span class="monitor-cell-num">' + fs.usage.toFixed(1) + '%</span>' +
                '</div></td>' +
                '<td><div class="monitor-cell-main">' +
                    '<span class="monitor-bar ' + inodeState + '"><i style="width:' + fs.inodeUsage.toFixed(1) + '%"></i></span>' +
                    '<span class="monitor-cell-num">' + fs.inodeUsage.toFixed(1) + '%</span>' +
                '</div></td>' +
                '<td><span class="monitor-badge ' + (fs.readOnly ? 'is-danger' : 'is-success') + '">' + (fs.readOnly ? '只读' : '读写') + '</span></td>' +
            '</tr>';
        }).join('');

        renderStats(el.processStats, [
            { label: '进程数', value: String(summary.processCount), sub: '运行中' },
            { label: '线程数', value: String(proc.threads || '--'), sub: 'threads' },
            { label: '文件句柄', value: proc.handles ? String(proc.handles) : '--', sub: 'open files' },
            {
                label: '僵尸进程',
                value: String(proc.zombies || 0),
                sub: 'zombie',
                state: proc.zombies ? 'warning' : 'success'
            }
        ]);
    }

    /**
     * 渲染硬件状态区块
     *
     * @param {Object} summary 实时指标
     */
    function renderHardware(summary) {
        const hw = summary.hardware;
        const tempState = hw.cpuTempC >= 80 ? 'danger' : hw.cpuTempC >= 70 ? 'warning' : 'success';

        renderStats(el.hardwareStats, [
            { label: 'CPU 温度', value: hw.cpuTempC.toFixed(1) + '°C', sub: hw.cpuFreqMhz + ' MHz', state: tempState },
            {
                label: 'GPU 利用率',
                value: hw.gpu.usage.toFixed(1) + '%',
                sub: '显存 ' + hw.gpu.memUsed + ' / ' + hw.gpu.memTotal + ' GB',
                state: hw.gpu.usage >= 90 ? 'warning' : 'success'
            },
            {
                label: 'GPU 温度',
                value: hw.gpu.tempC.toFixed(1) + '°C',
                sub: hw.gpu.powerW + ' W',
                state: hw.gpu.tempC >= 75 ? 'warning' : 'success'
            },
            {
                label: 'RAID 状态',
                value: hw.raid.level,
                sub: hw.raid.degradedDisks ? hw.raid.degradedDisks + ' 块磁盘降级' : '阵列正常',
                state: hw.raid.degradedDisks ? 'danger' : 'success'
            },
            {
                label: '内存 ECC',
                value: String(hw.eccErrors),
                sub: '可纠正错误累计',
                state: hw.eccErrors ? 'warning' : 'success'
            }
        ]);

        const devices = [];
        hw.fans.forEach(function (fan) {
            devices.push({ name: fan.label, value: fan.rpm + ' RPM' });
        });
        hw.psu.forEach(function (psu) {
            devices.push({ name: psu.label, value: psu.watts + ' W' });
        });
        devices.push({ name: 'RAID 控制器', value: hw.raid.level + ' · ' + (hw.raid.degradedDisks ? '降级' : '正常') });

        el.deviceList.innerHTML = devices.map(function (device) {
            return '<div class="monitor-device">' +
                '<span class="monitor-device-name">' + device.name + '</span>' +
                '<span class="monitor-device-value">' + device.value + '</span>' +
            '</div>';
        }).join('');
    }

    /**
     * 持续时长文案
     *
     * @param {string} iso 起始时间
     * @returns {string} 形如 2 小时 15 分钟
     */
    function durationText(iso) {
        const started = Date.parse(iso);
        if (!Number.isFinite(started)) return '--';
        const minutes = Math.max(0, Math.floor((Date.now() - started) / 60000));
        if (minutes < 60) return minutes + ' 分钟';
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return hours + ' 小时 ' + (minutes % 60) + ' 分钟';
        return Math.floor(hours / 24) + ' 天 ' + (hours % 24) + ' 小时';
    }

    /**
     * 渲染活跃告警
     *
     * @param {Array} alerts 告警列表
     */
    function renderAlerts(alerts) {
        el.alertHint.textContent = alerts.length ? alerts.length + ' 条待处理' : '全部正常';
        if (!alerts.length) {
            el.alertList.innerHTML = '<div class="monitor-alert-empty">当前没有活跃告警</div>';
            return;
        }
        el.alertList.innerHTML = alerts.map(function (alert) {
            return '<div class="monitor-alert is-' + alert.level + '">' +
                '<div class="monitor-alert-body">' +
                    '<div class="monitor-alert-head">' +
                        '<span class="monitor-alert-level is-' + alert.level + '">' + (alert.level === 'danger' ? '严重' : '警告') + '</span>' +
                        alert.metric +
                        '<span class="monitor-alert-value">' + alert.value + '</span>' +
                    '</div>' +
                    '<p class="monitor-alert-msg">' + alert.message + '</p>' +
                    '<p class="monitor-alert-meta">已持续 ' + durationText(alert.since) + '</p>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    /**
     * 渲染最近恢复的告警
     *
     * @param {Array} list 已恢复告警
     */
    function renderResolvedAlerts(list) {
        if (!el.resolvedList) return;
        if (!list.length) {
            el.resolvedList.innerHTML = '<div class="monitor-alert-empty">暂无恢复记录</div>';
            return;
        }
        el.resolvedList.innerHTML = list.map(function (item) {
            return '<div class="monitor-alert is-resolved">' +
                '<div class="monitor-alert-body">' +
                    '<div class="monitor-alert-head">' +
                        '<span class="monitor-alert-level is-resolved">已恢复</span>' +
                        item.metric +
                        '<span class="monitor-alert-value">' + item.duration + ' 分钟</span>' +
                    '</div>' +
                    '<p class="monitor-alert-msg">' + item.message + '</p>' +
                    '<p class="monitor-alert-meta">恢复于 ' + fmtDateTime(item.resolvedAt) + '</p>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    /**
     * 渲染运维事件时间线
     *
     * @param {Array} events 事件列表
     */
    function renderEvents(events) {
        el.eventList.innerHTML = events.map(function (event) {
            return '<li class="is-' + event.type + '">' +
                '<time>' + fmtDateTime(event.at) + '</time>' +
                event.message +
            '</li>';
        }).join('');
    }

    /**
     * 渲染安全与运维区块
     *
     * @param {Object} summary 实时指标
     */
    function renderSecurity(summary) {
        const sec = summary.security;

        renderStats(el.securityStats, [
            {
                label: '24h 登录失败',
                value: sec.failedLogins24h + ' 次',
                sub: '阈值 45 次',
                state: sec.failedLogins24h >= 45 ? 'warning' : 'success'
            },
            {
                label: '待安装补丁',
                value: sec.patchesPending + ' 个',
                sub: '含安全补丁',
                state: sec.patchesPending ? 'warning' : 'success'
            },
            {
                label: '最近备份',
                value: sec.lastBackup.status === 'success' ? '成功' : '失败',
                sub: fmtDateTime(sec.lastBackup.at) + ' · ' + sec.lastBackup.sizeGb + ' GB',
                state: sec.lastBackup.status === 'success' ? 'success' : 'danger'
            },
            {
                label: 'HTTPS 证书',
                value: sec.certDaysLeft + ' 天',
                sub: sec.certSubject,
                state: sec.certDaysLeft <= 7 ? 'danger' : sec.certDaysLeft <= 30 ? 'warning' : 'success'
            },
            {
                label: '主机到期',
                value: sec.hostDaysLeft + ' 天',
                sub: '续费提醒',
                state: sec.hostDaysLeft <= 30 ? 'warning' : 'success'
            },
            {
                label: '许可证到期',
                value: sec.licenseDaysLeft + ' 天',
                sub: sec.licenseName,
                state: sec.licenseDaysLeft <= 30 ? 'warning' : 'success'
            }
        ]);
    }

    /**
     * 渲染趋势图：只画已经滚入视口的图，每张图首绘时播放入场动画
     *
     * @param {string} [mode] 强制动画模式：none 切主题不播 / enter 入场；省略则按是否首绘自动判断
     * @param {string} [onlyKey] 只渲染指定图（滚动入场时用），省略则处理全部已入场图
     */
    function renderCharts(mode, onlyKey) {
        if (typeof echarts === 'undefined') return;

        const trendColor = cssVar('--color-text', '#111827');
        const mutedColor = cssVar('--color-text-muted', '#6b7280');
        const containers = { cpu: el.cpuChart, mem: el.memChart, disk: el.diskChart };
        const instances = { cpu: cpuChart, mem: memChart, disk: diskChart };

        CHART_DEFS.forEach(function (def) {
            if (onlyKey && def.key !== onlyKey) return;
            // 还没滚到这张图就先不画，等入场回调触发
            if (!revealedCharts.has(def.key)) return;
            const container = containers[def.key];
            if (!container) return;

            let motion = mode;
            if (motion !== 'none' && motion !== 'enter') {
                motion = drawnCharts.has(def.key) ? 'update' : 'enter';
            }

            if (!instances[def.key]) instances[def.key] = echarts.init(container);
            instances[def.key].setOption(
                buildOption(
                    state.history,
                    def.field,
                    def.peakField,
                    cssVar(def.colorVar, def.colorFallback),
                    def.label,
                    trendColor,
                    mutedColor,
                    motion
                ),
                // 入场与切主题整份重建；刷新用合并更新，折线才会平滑生长而不是重画
                motion !== 'update'
            );
            drawnCharts.add(def.key);
        });

        cpuChart = instances.cpu;
        memChart = instances.mem;
        diskChart = instances.disk;
    }

    /**
     * 注册趋势图卡片的滚动入场：滚到哪张，哪张才初始化并播放折线动画
     */
    function bindChartReveals() {
        if (!el.chartsWrap) return;
        Array.prototype.slice.call(el.chartsWrap.children).forEach(function (card, index) {
            const def = CHART_DEFS[index];
            if (!def) return;
            onReveal(card, function () {
                revealedCharts.add(def.key);
                renderCharts(null, def.key);
            });
        });

        // 扩展区块：滚到磁盘/网络、服务健康时才开始画图
        if (el.storageCard) {
            onReveal(el.storageCard, function () {
                revealedCharts.add('storage');
                renderStorageCharts('enter');
            });
        }
        if (el.serviceCard) {
            onReveal(el.serviceCard, function () {
                revealedCharts.add('service');
                renderServiceCharts('enter');
            });
        }
    }

    /**
     * 注册其余卡片的滚动入场：只做上浮浮现，不涉及数据动画
     */
    function bindCardReveals() {
        document.querySelectorAll('.page-monitor .card').forEach(function (card) {
            if (el.chartsWrap && card.parentNode === el.chartsWrap) return;
            onReveal(card, null);
        });
    }

    /**
     * 窗口尺寸变化时重绘图表
     */
    function handleResize() {
        [cpuChart, memChart, diskChart, ioChart, netChart, qpsChart, latencyChart].forEach(function (chart) {
            if (chart) chart.resize();
        });
    }

    // ===================== 趋势与预测 =====================

    /**
     * 预测时间转中文描述
     *
     * @param {number} days 距离今天的天数
     * @returns {string} 描述文案
     */
    function fmtForecast(days) {
        const date = new Date(Date.now() + days * 24 * 3600 * 1000);
        const hours = days * 24;
        if (hours < 1) return '约 ' + Math.max(1, Math.round(hours * 60)) + ' 分钟后';
        if (hours < 48) return '约 ' + Math.round(hours) + ' 小时后（' + fmtDayHour(date) + '）';
        return '约 ' + days.toFixed(1) + ' 天后（' + fmtDay(date) + '）';
    }

    /**
     * 按回归斜率推算何时达到阈值
     *
     * @param {Object} stats 统计数据
     * @param {number} threshold 阈值
     * @returns {string} 预测文案
     */
    function forecastText(stats, threshold) {
        if (!stats.data.length) return '暂无数据';
        if (state.historySpan < MIN_FORECAST_SPAN) return '时间跨度不足 6 小时，暂不预测';
        if (stats.slope === null || !Number.isFinite(stats.slope)) return '样本不足，暂不预测';
        if (stats.slope <= 0.01) return '按当前趋势不会达到';
        if (stats.current === null) return '暂无数据';
        if (stats.current >= threshold) return '当前已越过该线';
        const days = (threshold - stats.current) / stats.slope;
        if (!Number.isFinite(days) || days <= 0) return '按当前趋势不会达到';
        if (days > 3650) return '十年内不会达到';
        return fmtForecast(days);
    }

    /**
     * 渲染趋势预测区块
     */
    function renderInsights() {
        el.insightGrid.innerHTML = INSIGHT_METRICS.map(function (meta) {
            const stats = seriesStats(state.history, meta.field, meta.peakField);
            const slope = stats.slope;
            const slopeText = slope === null ? '--' : (slope >= 0 ? '+' : '') + slope.toFixed(2) + ' %/天';
            const currentText = stats.current === null ? '--' : fmtPercent(stats.current);
            const avgText = stats.avg === null ? '--' : fmtPercent(stats.avg);
            const peakText = stats.peak === null ? '--' : fmtPercent(stats.peak);
            const slopeUp = slope !== null && slope > 0.01;

            return '<div class="monitor-insight-item">' +
                '<div class="monitor-insight-head">' +
                    '<span class="monitor-insight-title">' + meta.title + '</span>' +
                    '<span class="monitor-insight-slope' + (slopeUp ? ' is-up' : '') + '">' + slopeText + '</span>' +
                '</div>' +
                '<p class="monitor-insight-line">当前 ' + currentText + ' · 均值 ' + avgText + ' · 峰值 ' + peakText + '</p>' +
                '<p class="monitor-insight-line">扩容线 ' + meta.expand + '%：' + forecastText(stats, meta.expand) + '</p>' +
                '<p class="monitor-insight-line">不可用线 100%：' + forecastText(stats, 100) + '</p>' +
            '</div>';
        }).join('');
    }

    // ===================== Top 进程 =====================

    /**
     * 渲染进程列表
     *
     * @param {Array} processes 进程数据
     */
    function renderProcesses(processes) {
        if (!processes.length) {
            el.processBody.innerHTML = '<tr><td colspan="4" class="text-3">暂无可展示的进程数据（非 Linux 平台不支持）</td></tr>';
            return;
        }
        el.processBody.innerHTML = processes.map(function (item) {
            return '<tr>' +
                '<td class="monitor-process-name" title="' + item.name + '">' + item.name + '</td>' +
                '<td class="monitor-num">' + item.pid + '</td>' +
                '<td class="monitor-num">' + fmtPercent(item.cpu) + '</td>' +
                '<td class="monitor-num">' + (Number(item.memMb).toFixed(1)) + '</td>' +
            '</tr>';
        }).join('');
    }

    /**
     * 同步进程排序按钮选中态
     */
    function syncProcessTabs() {
        el.processTabs.querySelectorAll('.monitor-tab').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.sort === state.sort);
        });
    }

    // ===================== 数据加载 =====================

    /**
     * 加载历史曲线
     *
     * @param {number} token 请求令牌，用于丢弃过期响应
     */
    function loadHistory(token) {
        const range = resolveRange();
        if (!range) {
            state.history = [];
            state.historySource = null;
            state.historySpan = 0;
            return;
        }
        const result = MockServer.getHistory(range.from, range.to);
        if (token !== undefined && token !== loadToken) return;

        state.history = Array.isArray(result.points) ? result.points : [];
        state.historySource = result.sources || null;

        // 优先用服务端回传的真实起止时间算跨度
        const realFrom = Date.parse(result.from);
        const realTo = Date.parse(result.to);
        state.historySpan = Number.isFinite(realFrom) && Number.isFinite(realTo) && realTo > realFrom
            ? realTo - realFrom
            : range.to - range.from;
    }

    /**
     * 加载并渲染全部数据
     */
    function loadAll() {
        const token = ++loadToken;

        const summary = MockServer.getSummary();
        const processes = MockServer.getProcesses(state.sort, 10);

        if (token !== loadToken) return;
        state.summary = summary;
        state.processes = processes;

        renderMeta(summary);
        renderMetricCards(buildMetricCards(summary));
        renderProcesses(processes);

        loadHistory(token);
        if (token !== loadToken) return;

        // 更新图表标题的区间说明与载入状态
        const label = rangeLabel();
        const smooth = smoothWindow();
        const suffix = ' <span class="sub">' + label + ' · 平滑 ' + smooth + ' 点</span>';
        el.cpuRangeLabel.innerHTML = suffix;
        el.memRangeLabel.innerHTML = suffix;
        el.diskRangeLabel.innerHTML = suffix;

        const isEmpty = state.history.length === 0;
        el.cpuEmpty.hidden = !isEmpty;
        el.memEmpty.hidden = !isEmpty;
        el.diskEmpty.hidden = !isEmpty;

        el.sourceHint.textContent = sourceLabel();
        el.rangeError.textContent = state.customError;

        renderCharts();
        renderInsights();

        // 全量扩展区块：实时指标、服务、主机、硬件、告警、事件、安全
        renderStorage(summary);
        renderService(summary);
        renderHost(summary);
        renderHardware(summary);
        state.alerts = MockServer.getAlerts(summary);
        renderAlerts(state.alerts);
        renderResolvedAlerts(MockServer.getResolvedAlerts());
        renderEvents(MockServer.getEvents());
        renderSecurity(summary);
    }

    /**
     * 只刷新进程列表（切换排序时用，避免整页重绘）
     */
    function loadProcesses() {
        state.processes = MockServer.getProcesses(state.sort, 10);
        renderProcesses(state.processes);
    }

    // ===================== 事件与初始化 =====================

    /**
     * 切换时间范围
     *
     * @param {string} key 预设 key
     */
    function setRange(key) {
        state.rangeKey = key;
        state.customError = '';

        if (key === 'custom') {
            // 首次进入自定义时给默认的最近 24 小时
            if (!state.customFrom || !state.customTo) {
                const to = Date.now();
                state.customFrom = fmtInputTime(to - 24 * 3600 * 1000);
                state.customTo = fmtInputTime(to);
                el.customFrom.value = state.customFrom;
                el.customTo.value = state.customTo;
            }
        } else {
            loadAll();
        }

        syncRangeUI();
    }

    /**
     * 应用自定义时间范围
     */
    function applyCustomRange() {
        const range = resolveRange();
        if (!range) {
            state.customError = '请选择有效的起止时间（起始需早于结束）';
            el.rangeError.textContent = state.customError;
            return;
        }
        state.customError = '';
        loadAll();
        syncRangeUI();
    }

    /**
     * CSV 单元格转义
     *
     * @param {*} value 原始值
     * @returns {string} 转义后的文本
     */
    function csvEscape(value) {
        const text = value === null || value === undefined ? '' : String(value);
        return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    }

    /**
     * 导出当前汇总指标与历史曲线为 CSV
     */
    function exportCsv() {
        const summary = state.summary;
        if (!summary) return;

        const rows = [];
        rows.push(['服务器监控导出', fmtDateTime(summary.at)]);
        rows.push([]);
        rows.push(['概览指标', '值']);
        rows.push(['CPU 使用率', summary.cpu.usage.toFixed(1) + '%']);
        rows.push(['内存使用率', summary.memory.usage.toFixed(1) + '%']);
        rows.push(['磁盘使用率', summary.disk.usage.toFixed(1) + '%']);
        rows.push(['1 分钟负载', summary.load[0]]);
        rows.push(['磁盘读 IOPS', summary.diskIO.readIops]);
        rows.push(['磁盘写 IOPS', summary.diskIO.writeIops]);
        rows.push(['磁盘平均延迟(ms)', summary.diskIO.awaitMs]);
        rows.push(['磁盘利用率(%)', summary.diskIO.util]);
        rows.push(['网络丢包率(%)', summary.network.lossRate]);
        rows.push(['网络错误率(%)', summary.network.errorRate]);
        rows.push(['TCP ESTABLISHED', summary.network.tcp.established]);
        rows.push(['QPS', summary.service.qps]);
        rows.push(['P50 延迟(ms)', summary.service.p50]);
        rows.push(['P95 延迟(ms)', summary.service.p95]);
        rows.push(['P99 延迟(ms)', summary.service.p99]);
        rows.push(['错误率(%)', summary.service.errorRate]);
        rows.push(['活跃告警数', state.alerts ? state.alerts.length : 0]);
        rows.push([]);
        rows.push(['时间', 'CPU%', '内存%', '磁盘%', 'iowait%', '磁盘util%', '读IOPS', '写IOPS', 'await(ms)', 'QPS', 'P95(ms)', '错误率%']);
        state.history.forEach(function (point) {
            rows.push([
                point.at,
                point.cpuUsage,
                point.memoryUsage,
                point.diskUsage,
                point.cpuIowait,
                point.diskUtil,
                point.diskReadIops,
                point.diskWriteIops,
                point.diskAwait,
                point.qps,
                point.latencyP95,
                point.errorRate
            ]);
        });

        const csv = rows.map(function (row) {
            return row.map(csvEscape).join(',');
        }).join('\r\n');

        // 带 BOM，Excel 打开不乱码
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'server-monitor-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.csv';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
    }

    /**
     * 导航高亮：滚动到哪个区块，对应导航项点亮
     */
    function bindNavHighlight() {
        if (!el.nav || typeof IntersectionObserver !== 'function') return;
        const items = Array.prototype.slice.call(el.nav.querySelectorAll('.monitor-nav-item'));
        const pairs = [];
        items.forEach(function (link) {
            const id = link.getAttribute('href').slice(1);
            const node = document.getElementById(id);
            if (node) pairs.push({ node: node, link: link });
        });
        if (!pairs.length) return;

        const observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                const hit = pairs.filter(function (pair) { return pair.node === entry.target; })[0];
                if (!hit) return;
                items.forEach(function (link) { link.classList.remove('is-active'); });
                hit.link.classList.add('is-active');
            });
        }, { rootMargin: '-30% 0px -60% 0px' });

        pairs.forEach(function (pair) { observer.observe(pair.node); });
    }

    /**
     * 绑定全部事件
     */
    function bindEvents() {
        el.rangeTabs.addEventListener('click', function (event) {
            const btn = event.target.closest('.monitor-tab');
            if (!btn) return;
            setRange(btn.dataset.key);
        });

        el.customFrom.addEventListener('change', function () {
            state.customFrom = el.customFrom.value;
        });
        el.customTo.addEventListener('change', function () {
            state.customTo = el.customTo.value;
        });
        el.customApply.addEventListener('click', applyCustomRange);

        el.processTabs.addEventListener('click', function (event) {
            const btn = event.target.closest('.monitor-tab');
            if (!btn) return;
            if (btn.dataset.sort === state.sort) return;
            state.sort = btn.dataset.sort;
            syncProcessTabs();
            loadProcesses();
        });

        el.refreshBtn.addEventListener('click', loadAll);

        // 对比昨日：叠加 24 小时前的同一时段曲线
        if (el.compareToggle) {
            el.compareToggle.addEventListener('change', function () {
                state.compare = el.compareToggle.checked;
                renderCharts('none');
                renderStorageCharts('none');
                renderServiceCharts('none');
            });
        }

        // 导出 CSV
        if (el.exportBtn) el.exportBtn.addEventListener('click', exportCsv);

        // 指标卡下钻：点击滚到对应明细区块
        if (el.metricCards) {
            el.metricCards.addEventListener('click', function (event) {
                const card = event.target.closest('.monitor-metric');
                if (!card || !card.dataset.drill) return;
                const target = document.getElementById(card.dataset.drill);
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        }

        el.themeBtn.addEventListener('click', function () {
            const root = document.documentElement;
            const isDark = root.getAttribute('data-theme') === 'dark';
            root.setAttribute('data-theme', isDark ? 'light' : 'dark');
            el.themeBtn.textContent = isDark ? '🌙 深色' : '☀️ 浅色';
        });

        window.addEventListener('resize', handleResize);

        // 锚点跳转会跳过中间区块，滚动时兜底补触发
        let revealTick = false;
        window.addEventListener('scroll', function () {
            if (revealTick) return;
            revealTick = true;
            requestAnimationFrame(function () {
                revealTick = false;
                flushReveals();
            });
        }, { passive: true });

        // 主题切换后重绘图表，让坐标轴颜色跟随（不播动画）
        const observer = new MutationObserver(function () {
            renderCharts('none');
            renderStorageCharts('none');
            renderServiceCharts('none');
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }

    /**
     * 页面入口
     */
    function init() {
        cacheDom();
        renderRangeTabs();
        syncRangeUI();
        syncProcessTabs();
        bindEvents();
        bindChartReveals();
        bindCardReveals();
        bindNavHighlight();

        // 默认展开「上线至今」，与现代监控面板习惯一致
        el.themeBtn.textContent = document.documentElement.getAttribute('data-theme') === 'dark' ? '☀️ 浅色' : '🌙 深色';

        loadAll();
        timer = setInterval(loadAll, REFRESH_MS);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
