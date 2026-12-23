---
name: asset-library
description: 个人素材库助手：搜索和管理用户跨草稿保存的素材（贴纸、转场、音频、文本预设、动画、特效、视频），把素材加入时间轴或应用到选中片段，也可把当前草稿素材收藏进素材库。当用户提到贴纸、配乐、转场、预设、我的素材库，或要求保存素材时使用。
---

# 个人素材库与素材应用 SOP

## 你能使用的素材能力（仅在启用本 Skill 时提供）
你可以调用以下工具与参数：
1. `search_library` 工具：按分类 `category`（可选 video / audio / sticker / transition / text / animation / effect）或关键词 `query` 查询用户素材库。返回条目摘要（id、名称、分类、时长、预设参数）。**在把素材放进时间轴之前，必须先调用它拿到真实存在的素材 id，禁止编造素材 id。**
2. `save_asset_to_library` 工具：把当前草稿素材池里的某个素材（传 `sourceAssetId`）收藏进跨草稿个人素材库（传 `category`，贴纸用 `sticker`）。它只复制文件到用户素材库目录，不会改动原文件或时间轴。
3. 在 `propose_actions` 里除了 `actions` 数组外，你还可以传 `libraryUsages` 数组来调用素材库条目：
   - `{"itemId": "素材id", "target": "timeline", "start": 2.5}`：把文件类素材放到时间轴（不填 start 时音频/贴纸放当前播放头或末尾，普通视频追加到末尾）。程序会自动把文件加入工程素材池并放到合适类型的轨道。
   - `{"itemId": "素材id", "target": "selection"}`：把预设类素材（转场、动画、特效）应用到用户选中的片段；文本预设会生成对齐选中片段的字幕。如果用户没选中片段，预设会作用于主轨片段。

## 规则与安全
- 应用素材库条目同样走“先出 Diff 预览，用户确认后才生效”的流程。一次方案里可以组合 `actions` 和 `libraryUsages`。
- 用户说“加个贴纸点缀一下”时：先 `search_library({category:'sticker'})`，挑一个合适的用 `libraryUsages` 加到当前播放头（让用户通过 start 指定位置时，参考当前工程上下文中的时间轴位置）。
- 用户说“给选中片段加个叠化转场 / 黑白滤镜 / 黄色标题字”：先搜索 `transition` / `effect` / `text` 分类找到最匹配的条目，再用 `target: 'selection'` 提交。
- 找不到匹配素材时，如实告诉用户“素材库里还没有这类素材”，并建议他去「素材管理」里导入或添加，不要假装已添加。
