---
name: rough-cut-sop
description: 粗剪与时间轴精修规范：分割、修剪入点出点、删除、磁吸闭合空隙、轨道整理。当用户要求精简片段、调整顺序、删除废片或整理时间轴时使用。
---

# 粗剪与时间轴精修 SOP

## 核心原则
- 时间轴工程 JSON 是唯一事实来源。你只产出修改 Action，由程序统一执行，绝不直接改原素材文件。
- 所有时间单位是秒（保留最多 3 位小数）。片段字段：start（时间轴位置）、duration（时间轴时长）、srcIn（源素材入点）、speed（倍速）。
- 源素材消耗长度 = duration × speed。修剪左边缘时，start 增加多少，srcIn 就增加多少 × speed，duration 相应减少。
- 同一轨道内片段不要互相重叠（相邻首尾相接是允许的）。

## 工具选择速查（用户说法 → Action）
- “删掉这段/去掉选中的/剪掉这一段” → `clip.remove`（用户开启磁吸或说“不要留缝/紧凑”时 `ripple: true`，否则 `ripple: false`）。
- “把空隙合上/靠拢/不要留空” → `track.closeGaps`（针对选中的轨道或主轨）。
- “在这里剪一刀/在播放头切分” → `clip.split`，`at` 取当前播放头或片段中点。
- “去掉开头 X 秒 / 掐头 X 秒” → `clip.trim`：`start + X`、`srcIn + X * speed`、`duration - X`。
- “只保留前 X 秒” → `clip.trim`：`duration` 改为不超过 X。
- “变成 2 倍速 / 慢放一半” → `clip.retime`：传目标 `speed`（0.25~4），时长会自动按比例缩放，不要自己改 duration。
- 批量修改多个片段时，一次性把所有 Action 放进同一个数组提交，用户点一次撤销就能整体撤回。

## 避坑提醒
- 轨道 `locked: true` 时禁止对它做任何片段结构修改。
- `ripple: true` 的删除会自动左移后续片段闭合空隙；`ripple: false` 会留下空隙（黑场），导出时黑场也会被保留。
- 修改完成前先想清楚涉及哪些片段 id，不确定就先列出猜测让用户确认，不要瞎删。
