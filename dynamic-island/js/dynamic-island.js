/**
 * 灵动岛消息提示 —— 原生 JS 实现
 *
 * @description 从学生管理系统 MessageDynamicIsland 组件移植
 * 原组件用 Vue 的 ref/computed 管理状态，这里改写为原生 DOM 操作
 * 尺寸计算、动画时序、显示时长算法与原实现保持一致
 */

(function (global) {
    'use strict';

    // ===================== 内部状态 =====================

    /** 当前存在的定时器，重新显示时统一清掉，避免多个动画叠加 */
    let timers = [];

    /** 根容器，全局只创建一个 */
    let rootEl = null;

    // ===================== 工具函数 =====================

    /**
     * 清空全部定时器
     */
    function clearTimers() {
        timers.forEach(function (id) { clearTimeout(id); });
        timers = [];
    }

    /**
     * 使用 DOM 元素精确测量文本宽度
     *
     * @param {string} text 要测量的文本
     * @returns {number} 文本实际渲染宽度（px）
     */
    function measureTextWidth(text) {
        const span = document.createElement('span');
        span.style.visibility = 'hidden';
        span.style.position = 'absolute';
        span.style.top = '0';
        span.style.left = '0';
        span.style.fontSize = '14px';
        span.style.fontWeight = '500';
        span.style.letterSpacing = '1px';
        span.style.lineHeight = '1.6';
        span.style.whiteSpace = 'nowrap';
        span.style.fontFamily =
            "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";
        span.textContent = text;
        document.body.appendChild(span);
        const width = span.offsetWidth;
        document.body.removeChild(span);
        return width;
    }

    /**
     * 计算灵动岛尺寸
     *
     * @param {string} message 消息内容
     * @returns {{ width: number, height: number, willWrap: boolean, actualLines: number }}
     */
    function calculateIslandSize(message) {
        const padding = 24; // 左右内边距各 12px
        const lineHeight = 22.4; // 14px * 1.6 line-height
        const maxWidth = Math.min(window.innerWidth * 0.8, 600);
        const textWidth = measureTextWidth(message);

        // 不换行时的理想宽度，超过上限则限制为上限（会换行）
        const idealWidth = textWidth + padding;
        const calculatedWidth = Math.min(Math.max(idealWidth, 126), maxWidth);
        const contentWidth = calculatedWidth - padding;
        const willWrap = textWidth > contentWidth;

        // 按平均字符宽度估算行数
        let actualLines = 1;
        if (willWrap) {
            const avgCharWidth = textWidth / message.length;
            const charsPerLine = Math.floor(contentWidth / avgCharWidth);
            actualLines = Math.ceil(message.length / charsPerLine);
        }

        const calculatedHeight = Math.max(actualLines * lineHeight + 24, 37);

        return {
            width: calculatedWidth,
            height: calculatedHeight,
            willWrap: willWrap,
            actualLines: actualLines
        };
    }

    /**
     * 根据文字长度计算显示时长
     *
     * @param {string} message 消息内容
     * @returns {number} 显示时长（毫秒），范围 1500ms ~ 5000ms
     */
    function calculateDuration(message) {
        const baseDuration = 1500;
        const totalDuration = baseDuration + message.length * 150;
        return Math.min(Math.max(totalDuration, 1500), 5000);
    }

    // ===================== 核心动画 =====================

    /**
     * 隐藏并清理灵动岛
     */
    function hide() {
        clearTimers();
        if (rootEl) {
            rootEl.innerHTML = '';
        }
    }

    /**
     * 显示灵动岛消息
     *
     * @param {string} message 消息内容
     * @param {string} type 消息类型 success | error | warning | info | default
     * @param {number} duration 显示时长（毫秒）
     */
    function show(message, type, duration) {
        type = type || 'default';
        duration = typeof duration === 'number' ? duration : calculateDuration(message);

        clearTimers();

        // 根容器只建一次
        if (!rootEl) {
            rootEl = document.createElement('div');
            rootEl.className = 'message-dynamic-island-root';
            document.body.appendChild(rootEl);
        }

        // 每次显示都重建节点，强制重新触发 CSS 动画（等价于原实现的 animationKey）
        rootEl.innerHTML = '';

        const container = document.createElement('div');
        container.className = 'message-dynamic-island-container';

        const island = document.createElement('div');
        island.className = 'message-dynamic-island message-dynamic-island--' + type;

        // 按文本计算尺寸
        const size = calculateIslandSize(message);
        island.style.width = size.width + 'px';
        island.style.height = size.height + 'px';

        // 光晕层
        const glow = document.createElement('div');
        glow.className = 'message-dynamic-island__glow';
        island.appendChild(glow);

        container.appendChild(island);
        rootEl.appendChild(container);

        // 扩展动画进行到一半（200ms）时让文字出现，与原实现一致
        timers.push(window.setTimeout(function () {
            const content = document.createElement('div');
            content.className = 'message-dynamic-island__content';
            content.textContent = message;
            // 需要换行时允许折行，否则单行显示
            if (size.willWrap) {
                content.style.whiteSpace = 'normal';
                content.style.wordBreak = 'break-word';
            } else {
                content.style.whiteSpace = 'nowrap';
            }
            island.appendChild(content);
        }, 200));

        // 显示时长结束后开始收缩
        timers.push(window.setTimeout(function () {
            island.classList.add('message-dynamic-island--shrink');
            // 收缩动画 1200ms，结束后整体隐藏
            timers.push(window.setTimeout(hide, 1200));
        }, duration + 800));

        return island;
    }

    // ===================== 对外 API =====================

    global.DynamicIsland = {
        show: show,
        hide: hide,
        success: function (message, duration) { return show(message, 'success', duration); },
        error: function (message, duration) { return show(message, 'error', duration); },
        warning: function (message, duration) { return show(message, 'warning', duration); },
        info: function (message, duration) { return show(message, 'info', duration); },
        default: function (message, duration) { return show(message, 'default', duration); }
    };
})(window);
