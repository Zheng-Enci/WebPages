# dynamic-island —— 灵动岛消息提示 🌊

从学生管理系统 `FrontEnd/src/components/DynamicIsland/MessageDynamicIsland` 移植而来，去掉 Vue 依赖，改成纯 HTML + CSS + JS。

## 直系文件 📄

| 文件 | 用途 |
|---|---|
| `index.html` | 演示页：五个按钮分别触发 success / error / warning / info / default，支持自定义文案与时长 |
| `css/dynamic-island.css` | 灵动岛全部样式与动画关键帧，从原组件 CSS 原样移植 |
| `js/dynamic-island.js` | 原生 JS 逻辑：文本宽度测量、尺寸计算、动画时序、函数式调用 API |

## 用法 🔧

```html
<link rel="stylesheet" href="./css/dynamic-island.css">
<script src="./js/dynamic-island.js"></script>
<script>
  DynamicIsland.success('操作成功');
  DynamicIsland.error('操作失败');
  DynamicIsland.warning('注意警告');
  DynamicIsland.info('系统提示');
  DynamicIsland.default('默认消息');
  // 自定义时长（毫秒），不传则按文字长度自动计算
  DynamicIsland.success('保存完成', 3000);
</script>
```

## 动画流程 ⏱️

缩小出现（400ms）→ 扩展尺寸（500ms，延迟 400ms）→ 内容淡入（200ms 时开始）→ 显示时长结束后收缩成小胶囊（1200ms）→ 消失。

## 注意事项 ⚠️

- CSS 变量在 `dynamic-island.css` 顶部 `:root` 定义，换配色改那里即可
- 支持深色模式：给 `<html>` 加 `class="dark"` 自动切换
- 原组件依赖项目的 `theme.css`，这里已把用到的变量单独抄了一份
