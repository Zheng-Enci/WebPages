/**
 * 服务器监控 —— 虚拟数据生成器
 *
 * @description 模拟后端 /api/monitor/* 三个接口的返回结构
 * - getSummary()    实时指标（每次调用有轻微波动，模拟 10 秒采样）
 * - getHistory()    历史采样（带日内周期、缓慢上涨趋势、偶发尖峰）
 * - getProcesses()  Top 进程列表（按 CPU 或内存排序）
 * 接入真实接口时，替换这三个函数即可，字段结构与原项目保持一致
 */

const MockServer = (function () {
    'use strict';

    /** 模拟的上线时间：12 天前 */
    const START_AT = Date.now() - 12 * 24 * 3600 * 1000;

    /** 采样粒度：10 分钟一个点 */
    const STEP_MS = 10 * 60 * 1000;

    /**
     * 线性同余伪随机数生成器
     * 用固定种子保证每次打开页面历史曲线一致，不会来回跳
     *
     * @param {number} seed 种子
     * @returns {Function} 返回 0~1 的随机数函数
     */
    function createRandom(seed) {
        let state = seed;
        return function () {
            state = (state * 1664525 + 1013904223) % 4294967296;
            return state / 4294967296;
        };
    }

    const rand = createRandom(20261210);

    /**
     * 把数值限制在指定区间
     *
     * @param {number} value 原始值
     * @param {number} min 下限
     * @param {number} max 上限
     * @returns {number} 限制后的值
     */
    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    /**
     * 保留一位小数
     *
     * @param {number} value 原始值
     * @returns {number} 一位小数
     */
    function round1(value) {
        return Math.round(value * 10) / 10;
    }

    // ===================== 历史采样 =====================

    /** 预生成的历史数据点 */
    const historyPoints = (function buildHistory() {
        const points = [];
        const total = Math.floor((Date.now() - START_AT) / STEP_MS);
        let memoryBase = 48;
        let diskBase = 38;

        for (let i = 0; i < total; i += 1) {
            const at = START_AT + i * STEP_MS;
            const hourOfDay = new Date(at).getHours() + new Date(at).getMinutes() / 60;

            // 日内周期：白天高、凌晨低
            const dayCycle = Math.sin((hourOfDay - 9) / 24 * Math.PI * 2) * 11;
            // 业务高峰：上午 10 点、下午 4 点各来一波
            const peak10 = Math.exp(-Math.pow(hourOfDay - 10, 2) / 4) * 16;
            const peak16 = Math.exp(-Math.pow(hourOfDay - 16, 2) / 4) * 13;
            // 采样噪声
            const noise = (rand() - 0.5) * 7;

            const cpu = clamp(34 + dayCycle + peak10 + peak16 + noise, 6, 96);
            // 内存缓慢上升：每天约涨 0.5 个百分点，用于演示趋势预测
            memoryBase += 0.0035;
            const memory = clamp(memoryBase + dayCycle * 0.35 + noise * 0.6, 30, 94);
            // 磁盘涨得更慢
            diskBase += 0.0009;
            const disk = clamp(diskBase + noise * 0.25, 25, 88);

            // 峰值 = 均值 + 桶内瞬时冲高
            const cpuPeak = clamp(cpu + rand() * 9, 10, 100);
            const memoryPeak = clamp(memory + rand() * 5, 30, 100);
            const diskPeak = clamp(disk + rand() * 2, 25, 100);

            points.push({
                at: new Date(at).toISOString(),
                cpuUsage: round1(cpu),
                cpuPeak: round1(cpuPeak),
                memoryUsage: round1(memory),
                memoryPeak: round1(memoryPeak),
                diskUsage: round1(disk),
                diskPeak: round1(diskPeak)
            });
        }
        return points;
    })();

    // ===================== 实时指标 =====================

    /** 最近一次实时指标，刷新时在它基础上小幅波动，避免曲线乱跳 */
    let lastSummary = null;

    /**
     * 生成实时指标
     *
     * @returns {Object} 与后端 /api/monitor/summary 相同结构
     */
    function getSummary() {
        const now = Date.now();
        const base = lastSummary || {
            cpu: 38,
            memory: 61,
            disk: 42,
            load: 1.6
        };

        // 围绕上一帧小幅游走
        const cpu = clamp(base.cpu + (Math.random() - 0.5) * 6, 8, 95);
        const memory = clamp(base.memory + (Math.random() - 0.5) * 2.4, 30, 93);
        const disk = clamp(base.disk + (Math.random() - 0.5) * 0.4, 25, 90);
        const load1 = clamp(base.load + (Math.random() - 0.5) * 0.5, 0.1, 7);

        lastSummary = { cpu: cpu, memory: memory, disk: disk, load: load1 };

        // 每核使用率：在整体使用率上下浮动
        const perCore = [];
        for (let i = 0; i < 8; i += 1) {
            perCore.push(round1(clamp(cpu + (Math.random() - 0.5) * 22, 1, 100)));
        }

        const memTotal = 16 * 1024 ** 3;
        const memUsed = memTotal * memory / 100;
        const swapTotal = 4 * 1024 ** 3;
        const swapUsed = swapTotal * clamp(memory * 0.18, 0, 60) / 100;

        return {
            at: new Date(now).toISOString(),
            uptime: (now - START_AT) / 1000,
            processCount: 180 + Math.floor(Math.random() * 40),
            cpu: {
                usage: round1(cpu),
                perCore: perCore
            },
            memory: {
                usage: round1(memory),
                used: memUsed,
                total: memTotal,
                swap: {
                    usage: round1(swapUsed / swapTotal * 100),
                    used: swapUsed,
                    total: swapTotal
                }
            },
            disk: {
                usage: round1(disk),
                used: 512 * 1024 ** 3 * disk / 100,
                total: 512 * 1024 ** 3
            },
            load: [
                round1(load1),
                round1(load1 * 0.86 + Math.random() * 0.3),
                round1(load1 * 0.72 + Math.random() * 0.4)
            ],
            network: {
                rxBytesPerSec: 1024 * (320 + Math.random() * 900),
                txBytesPerSec: 1024 * (120 + Math.random() * 420)
            }
        };
    }

    // ===================== 历史曲线 =====================

    /**
     * 按时间窗口返回历史采样
     *
     * @param {number} from 起始时间戳，0 表示「上线至今」
     * @param {number} to 结束时间戳
     * @returns {Object} { points, from, to, sources }
     */
    function getHistory(from, to) {
        const realFrom = from && from > 0 ? from : START_AT;
        const realTo = to || Date.now();

        const points = historyPoints.filter(function (point) {
            const time = Date.parse(point.at);
            return time >= realFrom && time <= realTo;
        });

        return {
            points: points,
            from: new Date(points.length ? realFrom : realTo).toISOString(),
            to: new Date(realTo).toISOString(),
            sources: {
                db: points.length,
                sysstat: Math.floor(points.length * 0.35),
                memory: 0
            }
        };
    }

    // ===================== Top 进程 =====================

    /** 进程名池，覆盖常见服务类型 */
    const PROCESS_NAMES = [
        'node',
        'nginx: worker process',
        'mysqld',
        'redis-server',
        'java',
        'php-fpm',
        'python3',
        'pm2 God Daemon',
        'docker-proxy',
        'sshd',
        'cron',
        'systemd-journald',
        'containerd',
        'mongod'
    ];

    /**
     * 生成 Top 进程列表
     *
     * @param {string} sort 排序字段 cpu | mem
     * @param {number} limit 返回条数
     * @returns {Array} 进程数组
     */
    function getProcesses(sort, limit) {
        sort = sort || 'cpu';
        limit = limit || 10;

        const list = PROCESS_NAMES.map(function (name, index) {
            return {
                pid: 1000 + index * 137 + Math.floor(Math.random() * 90),
                name: name,
                cpu: round1(clamp(Math.random() * 42, 0.2, 99)),
                memMb: round1(20 + Math.random() * 780)
            };
        });

        list.sort(function (a, b) {
            return sort === 'mem' ? b.memMb - a.memMb : b.cpu - a.cpu;
        });

        return list.slice(0, limit);
    }

    return {
        getSummary: getSummary,
        getHistory: getHistory,
        getProcesses: getProcesses,
        START_AT: START_AT
    };
})();
