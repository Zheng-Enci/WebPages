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

            // 磁盘忙碌度：容量高时更容易繁忙，用于派生 iowait 与读写延迟
            const diskUtil = clamp(disk * 0.92 + rand() * 9, 5, 99);
            const readIops = clamp(150 + cpu * 5.2 + rand() * 150, 40, 3200);
            const writeIops = clamp(80 + memory * 2.4 + rand() * 120, 30, 1900);
            const diskAwait = clamp(0.6 + Math.pow(diskUtil / 100, 3) * 16 + rand() * 0.6, 0.3, 45);

            // 服务层：请求量跟随业务高峰，延迟与错误率随资源压力上升
            const qps = clamp(430 + dayCycle * 17 + peak10 * 26 + peak16 * 21 + noise * 12, 180, 2600);
            const latencyP95 = clamp(36 + cpu * 0.85 + noise * 2.6 + Math.max(0, diskUtil - 85) * 1.8, 22, 900);
            const errorRate = clamp(0.05 + Math.max(0, cpu - 70) * 0.032 + rand() * 0.11, 0.01, 4.5);
            const lossRate = clamp(0.02 + Math.max(0, cpu - 75) * 0.018 + rand() * 0.03, 0, 2.5);

            points.push({
                at: new Date(at).toISOString(),
                cpuUsage: round1(cpu),
                cpuPeak: round1(cpuPeak),
                memoryUsage: round1(memory),
                memoryPeak: round1(memoryPeak),
                diskUsage: round1(disk),
                diskPeak: round1(diskPeak),
                cpuSys: round1(clamp(7 + cpu * 0.13 + noise * 0.4, 2, 32)),
                cpuIowait: round1(clamp(1.2 + Math.max(0, diskUtil - 60) * 0.09 + rand() * 1.1, 0.1, 22)),
                diskUtil: round1(diskUtil),
                diskReadIops: Math.round(readIops),
                diskWriteIops: Math.round(writeIops),
                diskAwait: round1(diskAwait),
                netRxKb: Math.round(clamp(260 + qps * 0.42 + noise * 30, 80, 6400)),
                netTxKb: Math.round(clamp(120 + qps * 0.19 + noise * 22, 40, 3800)),
                lossRate: Number(lossRate.toFixed(2)),
                qps: Math.round(qps),
                latencyP50: Math.round(latencyP95 * 0.42),
                latencyP95: Math.round(latencyP95),
                latencyP99: Math.round(latencyP95 * 1.75),
                errorRate: Number(errorRate.toFixed(2))
            });
        }
        return points;
    })();

    // ===================== 实时指标 =====================

    /** 最近一次实时指标，刷新时在它基础上小幅波动，避免曲线乱跳 */
    let lastSummary = null;

    /** 累计 OOM 次数，演示用：偶发递增，不随刷新清零 */
    let oomTotal = 0;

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

        // ---- 磁盘 I/O ----
        const diskUtil = round1(clamp(disk * 0.95 + Math.random() * 8, 5, 99));
        const readIops = round1(clamp(180 + cpu * 5 + Math.random() * 160, 40, 3200));
        const writeIops = round1(clamp(90 + memory * 2.3 + Math.random() * 130, 30, 1900));
        const awaitMs = round1(clamp(0.7 + Math.pow(diskUtil / 100, 3) * 16 + Math.random() * 1.5, 0.3, 45));

        // ---- 多挂载点：/data 长期偏高，用来演示容量告警 ----
        const GB = 1024 ** 3;
        const filesystems = [
            { mount: '/', usage: round1(disk), total: 512 * GB, inodeUsage: round1(clamp(disk * 0.35, 2, 60)) },
            { mount: '/var', usage: round1(clamp(66 + Math.random() * 1.2, 60, 78)), total: 200 * GB, inodeUsage: round1(clamp(28 + Math.random() * 2, 20, 40)) },
            { mount: '/data', usage: round1(clamp(85.4 + Math.random() * 0.5, 84, 88)), total: 2048 * GB, inodeUsage: round1(clamp(12 + Math.random(), 10, 16)) }
        ].map(function (item) {
            return {
                mount: item.mount,
                usage: item.usage,
                used: item.total * item.usage / 100,
                total: item.total,
                inodeUsage: item.inodeUsage,
                readOnly: false
            };
        });

        // ---- 服务层黄金信号 ----
        const qps = Math.round(clamp(420 + Math.random() * 760, 180, 2600));
        const p50 = round1(16 + Math.random() * 12);
        const p95 = round1(p50 * 2.2 + Math.random() * 42);
        const p99 = round1(p95 * 1.55 + Math.random() * 34);
        const apiErrorRate = Number(clamp(0.05 + Math.random() * 0.6, 0.01, 4.5).toFixed(2));
        const apdex = Number(clamp(0.97 - apiErrorRate * 0.04, 0.7, 1).toFixed(3));

        // ---- 网络质量 ----
        const lossRate = Number(clamp(0.03 + Math.random() * 0.22, 0, 2).toFixed(2));
        const netErrorRate = Number(clamp(0.002 + Math.random() * 0.02, 0, 0.2).toFixed(3));
        const bandwidthUtil = round1(clamp(12 + Math.random() * 18, 3, 80));

        // ---- 主机细分 ----
        const cpuTempC = round1(clamp(43 + cpu * 0.42 + Math.random() * 4, 38, 92));
        const cpuFreqMhz = Math.round(clamp(2400 + cpu * 12 + Math.random() * 180, 2400, 3800));
        const runQueue = Math.round(clamp(cpu / 12 + Math.random() * 2, 0, 24));
        const ctxSwitchPerSec = Math.round(clamp(8200 + cpu * 260 + Math.random() * 900, 5000, 60000));

        if (Math.random() < 0.01) oomTotal += 1;

        // ---- GPU：型号与用量在顶部指标卡和硬件区块共用，避免同页出现两份矛盾数据 ----
        const gpuName = 'NVIDIA GeForce RTX 4060 Ti';
        const gpuUtil = round1(clamp(18 + Math.random() * 40, 5, 96));
        const gpuMemUsedMb = Math.round(480 + Math.random() * 240);
        const gpuMemTotalMb = 8188;
        const gpuTempC = round1(clamp(34 + gpuUtil * 0.18 + Math.random() * 4, 32, 78));

        // ---- 硬件 ----
        const hardware = {
            cpuTempC: cpuTempC,
            cpuFreqMhz: cpuFreqMhz,
            fans: [
                { label: 'CPU 风扇', rpm: Math.round(1900 + Math.random() * 300), status: 'ok' },
                { label: '机箱风扇 1', rpm: Math.round(1500 + Math.random() * 260), status: 'ok' },
                { label: '机箱风扇 2', rpm: Math.round(1480 + Math.random() * 280), status: 'ok' }
            ],
            psu: [
                { label: '电源 A', watts: Math.round(280 + Math.random() * 60), status: 'ok' },
                { label: '电源 B', watts: Math.round(270 + Math.random() * 55), status: 'ok' }
            ],
            raid: { level: 'RAID 10', status: 'normal', degradedDisks: 0 },
            eccErrors: 0,
            gpu: {
                name: gpuName,
                usage: gpuUtil,
                memUsed: round1(gpuMemUsedMb / 1024),
                memTotal: round1(gpuMemTotalMb / 1024),
                tempC: gpuTempC,
                powerW: Math.round(65 + Math.random() * 70)
            }
        };

        // ---- 安全与运维 ----
        const security = {
            failedLogins24h: 9 + Math.floor(Math.random() * 38),
            patchesPending: 3,
            certDaysLeft: 21,
            certSubject: '*.example.com',
            hostDaysLeft: 96,
            licenseDaysLeft: 214,
            licenseName: '监控采集 Agent 授权',
            lastBackup: {
                at: new Date(now - 2 * 3600 * 1000).toISOString(),
                status: 'success',
                sizeGb: 412
            }
        };

        const endpoints = [
            { name: 'API 网关', status: 200, latencyMs: 42, certDaysLeft: 68 },
            { name: '管理后台', status: 200, latencyMs: 118, certDaysLeft: 21 },
            { name: '对象存储', status: 200, latencyMs: 25, certDaysLeft: 143 },
            { name: '消息队列', status: 200, latencyMs: 12, certDaysLeft: 90 }
        ];

        // 依赖组件：连接池、缓存命中、消息堆积这类业务侧信号
        const dependencies = [
            { name: 'MySQL', metrics: '连接 ' + (72 + Math.floor(Math.random() * 30)) + ' / 300 · 慢查询 3 次/分', status: 'ok' },
            { name: 'Redis', metrics: '命中率 ' + (95.8 + Math.random() * 1.2).toFixed(1) + '% · 内存 3.2 / 8 GB', status: 'ok' },
            {
                name: 'RabbitMQ',
                metrics: '堆积 ' + (800 + Math.floor(Math.random() * 900)) + ' 条 · 消费 480 条/秒',
                status: 'warning'
            },
            { name: 'Elasticsearch', metrics: '集群 green · 分片 120 · 延迟 8 ms', status: 'ok' }
        ];

        return {
            at: new Date(now).toISOString(),
            uptime: (now - START_AT) / 1000,
            processCount: 180 + Math.floor(Math.random() * 40),
            processes: {
                threads: 1180 + Math.floor(Math.random() * 320),
                handles: 27600 + Math.floor(Math.random() * 4200),
                zombies: Math.random() < 0.12 ? 1 : 0
            },
            logs: {
                errorsLastHour: Math.floor(Math.random() * 6),
                warningsLastHour: 4 + Math.floor(Math.random() * 10)
            },
            cpu: {
                usage: round1(cpu),
                perCore: perCore,
                user: round1(clamp(cpu * 0.62 + Math.random() * 3, 3, 78)),
                sys: round1(clamp(8 + cpu * 0.14 + Math.random() * 2, 2, 34)),
                iowait: round1(clamp(1.4 + Math.max(0, disk - 55) * 0.16 + Math.random() * 1.4, 0.1, 20)),
                steal: round1(clamp(0.3 + Math.random() * 0.6, 0.1, 3)),
                temperature: cpuTempC,
                frequencyMhz: cpuFreqMhz,
                runQueue: runQueue,
                contextSwitches: ctxSwitchPerSec
            },
            memory: {
                usage: round1(memory),
                used: memUsed,
                total: memTotal,
                available: Math.max(0, memTotal - memUsed),
                cached: memTotal * clamp(0.18 + Math.random() * 0.06, 0.1, 0.35),
                oomCount: oomTotal,
                swapInKbPerSec: round1(clamp(Math.random() * 28, 0, 90)),
                swapOutKbPerSec: round1(clamp(Math.random() * 14, 0, 70)),
                swap: {
                    usage: round1(swapUsed / swapTotal * 100),
                    used: swapUsed,
                    total: swapTotal
                }
            },
            disk: {
                usage: round1(disk),
                used: 512 * GB * disk / 100,
                total: 512 * GB
            },
            diskIO: {
                readIops: readIops,
                writeIops: writeIops,
                readMb: round1(readIops * 0.062),
                writeMb: round1(writeIops * 0.058),
                awaitMs: awaitMs,
                util: diskUtil,
                queueDepth: round1(clamp(diskUtil / 4 + Math.random() * 3, 0, 32))
            },
            gpu: {
                name: gpuName,
                util: gpuUtil,
                memUsedMb: gpuMemUsedMb,
                memTotalMb: gpuMemTotalMb,
                tempC: gpuTempC
            },
            filesystems: filesystems,
            load: [
                round1(load1),
                round1(load1 * 0.86 + Math.random() * 0.3),
                round1(load1 * 0.72 + Math.random() * 0.4)
            ],
            network: {
                rxBytesPerSec: 1024 * (320 + Math.random() * 900),
                txBytesPerSec: 1024 * (120 + Math.random() * 420),
                lossRate: lossRate,
                errorRate: netErrorRate,
                bandwidthUtil: bandwidthUtil,
                retrans: Number(clamp(0.02 + Math.random() * 0.07, 0.01, 1).toFixed(2)),
                rttMs: round1(clamp(7 + Math.max(0, cpu - 60) * 0.28 + Math.random() * 3, 4, 120)),
                dnsMs: round1(clamp(3 + Math.random() * 5, 2, 40)),
                tcp: {
                    established: 240 + Math.floor(Math.random() * 220),
                    timeWait: 90 + Math.floor(Math.random() * 160),
                    closeWait: Math.floor(Math.random() * 18),
                    listen: 22
                }
            },
            service: {
                qps: qps,
                p50: p50,
                p95: p95,
                p99: p99,
                errorRate: apiErrorRate,
                apdex: apdex
            },
            hardware: hardware,
            security: security,
            endpoints: endpoints,
            dependencies: dependencies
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

    // ===================== 告警与事件 =====================

    /**
     * 按当前指标推导活跃告警：只列出越过阈值、需要人看的项
     *
     * @param {Object} summary 实时指标
     * @returns {Array} 告警列表
     */
    function getAlerts(summary) {
        const now = Date.now();
        const alerts = [];

        summary.filesystems.forEach(function (fs) {
            if (fs.usage < 80) return;
            alerts.push({
                id: 'fs-' + fs.mount,
                level: fs.usage >= 90 ? 'danger' : 'warning',
                metric: '磁盘容量 ' + fs.mount,
                message: fs.mount + ' 使用率 ' + fs.usage.toFixed(1) + '%，建议清理或扩容',
                value: fs.usage.toFixed(1) + '%',
                since: new Date(now - 36 * 60 * 1000).toISOString()
            });
        });

        if (summary.cpu.temperature >= 75) {
            alerts.push({
                id: 'cpu-temp',
                level: summary.cpu.temperature >= 85 ? 'danger' : 'warning',
                metric: 'CPU 温度',
                message: 'CPU 温度 ' + summary.cpu.temperature.toFixed(1) + '°C，注意散热',
                value: summary.cpu.temperature.toFixed(1) + '°C',
                since: new Date(now - 18 * 60 * 1000).toISOString()
            });
        }

        if (summary.memory.swap.usage >= 55) {
            alerts.push({
                id: 'swap',
                level: 'warning',
                metric: 'Swap 使用率',
                message: 'Swap 已用 ' + summary.memory.swap.usage.toFixed(1) + '%，内存可能不足',
                value: summary.memory.swap.usage.toFixed(1) + '%',
                since: new Date(now - 64 * 60 * 1000).toISOString()
            });
        }

        if (summary.service.errorRate >= 1) {
            alerts.push({
                id: 'http-error',
                level: summary.service.errorRate >= 2 ? 'danger' : 'warning',
                metric: '接口错误率',
                message: '5xx 比例 ' + summary.service.errorRate.toFixed(2) + '%，超过 1% 阈值',
                value: summary.service.errorRate.toFixed(2) + '%',
                since: new Date(now - 12 * 60 * 1000).toISOString()
            });
        }

        if (summary.network.lossRate >= 0.8) {
            alerts.push({
                id: 'packet-loss',
                level: 'warning',
                metric: '网络丢包',
                message: '丢包率 ' + summary.network.lossRate.toFixed(2) + '%，链路可能拥塞',
                value: summary.network.lossRate.toFixed(2) + '%',
                since: new Date(now - 26 * 60 * 1000).toISOString()
            });
        }

        if (summary.security.certDaysLeft <= 30) {
            alerts.push({
                id: 'cert',
                level: summary.security.certDaysLeft <= 7 ? 'danger' : 'warning',
                metric: 'HTTPS 证书',
                message: summary.security.certSubject + ' 将在 ' + summary.security.certDaysLeft + ' 天后到期',
                value: summary.security.certDaysLeft + ' 天',
                since: new Date(now - 72 * 3600 * 1000).toISOString()
            });
        }

        if (summary.security.failedLogins24h >= 45) {
            alerts.push({
                id: 'login-failed',
                level: 'warning',
                metric: '登录失败',
                message: '24 小时内登录失败 ' + summary.security.failedLogins24h + ' 次，疑似暴力破解',
                value: summary.security.failedLogins24h + ' 次',
                since: new Date(now - 5 * 3600 * 1000).toISOString()
            });
        }

        if (summary.security.lastBackup.status !== 'success') {
            alerts.push({
                id: 'backup',
                level: 'danger',
                metric: '备份任务',
                message: '最近一次备份未成功，请检查备份任务',
                value: summary.security.lastBackup.status,
                since: new Date(now - 9 * 3600 * 1000).toISOString()
            });
        }

        if (summary.hardware.raid.degradedDisks > 0) {
            alerts.push({
                id: 'raid',
                level: 'danger',
                metric: 'RAID 阵列',
                message: 'RAID 有 ' + summary.hardware.raid.degradedDisks + ' 块磁盘降级',
                value: '降级',
                since: new Date(now - 2 * 3600 * 1000).toISOString()
            });
        }

        return alerts;
    }

    /**
     * 最近 48 小时的运维事件（发布、备份、告警、变更、重启等）
     *
     * @returns {Array} 事件列表，按时间倒序
     */
    function getEvents() {
        const now = Date.now();
        const minutesAgo = function (minutes) {
            return new Date(now - minutes * 60 * 1000).toISOString();
        };
        return [
            { at: minutesAgo(8), type: 'deploy', message: 'v2.4.1 发布完成，灰度比例 100%' },
            { at: minutesAgo(42), type: 'backup', message: '每日全量备份完成，共 412 GB' },
            { at: minutesAgo(96), type: 'alert', message: '磁盘 /data 使用率越过 80% 告警线' },
            { at: minutesAgo(190), type: 'config', message: 'Nginx upstream 权重调整' },
            { at: minutesAgo(320), type: 'restart', message: 'node 服务健康检查失败，自动重启' },
            { at: minutesAgo(520), type: 'system', message: '内核安全补丁安装完成，等待重启生效' }
        ];
    }

    /**
     * 最近恢复的告警：体现「触发 → 处理 → 恢复」的闭环
     *
     * @returns {Array} 已恢复告警列表
     */
    function getResolvedAlerts() {
        const now = Date.now();
        const minutesAgo = function (minutes) {
            return new Date(now - minutes * 60 * 1000).toISOString();
        };
        return [
            {
                level: 'warning',
                metric: 'CPU 使用率',
                message: 'CPU 连续 5 分钟超过 80%，已回落到 45%',
                resolvedAt: minutesAgo(150),
                duration: 18
            },
            {
                level: 'danger',
                metric: '接口错误率',
                message: '5xx 比例一度升到 4.2%，发布回滚后恢复',
                resolvedAt: minutesAgo(320),
                duration: 9
            },
            {
                level: 'warning',
                metric: '网络丢包',
                message: '丢包率 1.8%，链路切换后恢复',
                resolvedAt: minutesAgo(560),
                duration: 6
            }
        ];
    }

    return {
        getSummary: getSummary,
        getHistory: getHistory,
        getProcesses: getProcesses,
        getAlerts: getAlerts,
        getEvents: getEvents,
        getResolvedAlerts: getResolvedAlerts,
        START_AT: START_AT
    };
})();
