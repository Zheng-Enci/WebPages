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
        customError: ''
    };

    let cpuChart = null;
    let memChart = null;
    let diskChart = null;
    let timer = null;
    let loadToken = 0;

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
     * 计算四张指标卡的数据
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

    /**
     * 渲染四张指标环卡（首次创建节点，之后只更新内容避免重播入场动画）
     *
     * @param {Array} cards 卡片数据
     */
    function renderMetricCards(cards) {
        const firstRender = el.metricCards.children.length === 0;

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
            } else {
                node = el.metricCards.children[index];
            }

            node.className = 'monitor-metric is-' + card.state;
            node.querySelector('.monitor-ring-svg').setAttribute('aria-label', card.title + ' ' + card.percentText + '，' + card.stateLabel);

            const ringValue = node.querySelector('.monitor-ring-value');
            ringValue.style.strokeDasharray = String(RING_CIRCUM);
            ringValue.style.strokeDashoffset = String(card.dashoffset);

            node.querySelector('.monitor-ring-center strong').textContent = card.percentText;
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
     * @returns {Object} ECharts option
     */
    function buildOption(points, field, peakField, color, label, trendColor, mutedColor) {
        const stats = seriesStats(points, field, peakField);
        const smoothData = movingAverage(stats.data, smoothWindow());
        const visibleMax = Math.max(stats.peak || 0, stats.avg || 0);
        const yMax = stats.data.length ? (niceAxisMax(visibleMax) || 100) : 100;

        const series = [
            {
                name: '原始',
                type: 'line',
                smooth: false,
                symbol: 'none',
                connectNulls: true,
                lineStyle: { width: 1, color: mutedColor, opacity: 0.55 },
                itemStyle: { color: mutedColor },
                data: stats.data,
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
                data: smoothData,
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
                data: stats.peakData,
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

        return {
            animationDuration: 600,
            animationEasing: 'cubicOut',
            legend: {
                right: 0,
                top: 0,
                icon: 'roundRect',
                itemWidth: 16,
                itemHeight: 2,
                itemGap: 14,
                textStyle: { color: cssVar('--color-text-muted', '#6b7280'), fontSize: 11 },
                selected: { 原始: false },
                data: series.map(function (item) { return item.name; })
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
            series: series
        };
    }

    /**
     * 初始化并渲染三张趋势图
     */
    function renderCharts() {
        if (typeof echarts === 'undefined') return;
        if (!cpuChart && el.cpuChart) cpuChart = echarts.init(el.cpuChart);
        if (!memChart && el.memChart) memChart = echarts.init(el.memChart);
        if (!diskChart && el.diskChart) diskChart = echarts.init(el.diskChart);

        const trendColor = cssVar('--color-text', '#111827');
        const mutedColor = cssVar('--color-text-muted', '#6b7280');

        if (cpuChart) {
            cpuChart.setOption(buildOption(state.history, 'cpuUsage', 'cpuPeak', cssVar('--color-brand', '#4f6ef2'), 'CPU', trendColor, mutedColor), true);
        }
        if (memChart) {
            memChart.setOption(buildOption(state.history, 'memoryUsage', 'memoryPeak', cssVar('--color-success', '#22c55e'), '内存', trendColor, mutedColor), true);
        }
        if (diskChart) {
            diskChart.setOption(buildOption(state.history, 'diskUsage', 'diskPeak', cssVar('--color-warning', '#f59e0b'), '磁盘', trendColor, mutedColor), true);
        }
    }

    /**
     * 窗口尺寸变化时重绘图表
     */
    function handleResize() {
        if (cpuChart) cpuChart.resize();
        if (memChart) memChart.resize();
        if (diskChart) diskChart.resize();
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

        el.themeBtn.addEventListener('click', function () {
            const root = document.documentElement;
            const isDark = root.getAttribute('data-theme') === 'dark';
            root.setAttribute('data-theme', isDark ? 'light' : 'dark');
            el.themeBtn.textContent = isDark ? '🌙 深色' : '☀️ 浅色';
        });

        window.addEventListener('resize', handleResize);

        // 主题切换后重绘图表，让坐标轴颜色跟随
        const observer = new MutationObserver(function () {
            renderCharts();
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
