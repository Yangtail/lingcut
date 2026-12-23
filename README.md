# 灵剪 AI（LingCut）

面向剪辑师的本地粗剪副驾桌面应用。人与 AI 共用同一份工程 JSON 清单，先审后剪、可撤销，原素材只读不覆盖。

## 核心能力

- **文稿粗剪**：本地 Whisper 语音识别转逐句文稿（标准模型已内置在安装包中），单击定位、试听本句、双击改字。
- **先审后剪**：停顿、口癖、重复句扫描生成建议清单；支持带上下文试听、预演删减效果，勾选后才应用到时间轴。
- **非破坏性恢复**：已删片段可单条恢复或 Ctrl+Z 整批撤回；支持把已删源区间按原叙事顺序插回。
- **双模式共存**：左侧面板支持「文稿 / 对话」切换，预览区支持「画布 / 审片」切换；AI 对话方案走 Diff 预览确认。
- **字幕与导出**：识别文稿自动铺到字幕轨并与文稿双向同步编辑；导出粗剪 MP4 与按新时间轴对齐的 SRT 字幕。
- **本地桌面运行**：Electron + Express 本地后端 + FFmpeg 渲染，数据保存在系统用户目录。

## 下载成品

请前往仓库右侧 **Releases** 页面下载最新版本：

- `LingCut-Setup-x.x.x.exe`：Windows 安装版（自动创建桌面快捷方式）。
- `LingCut-Portable-x.x.x.exe`：Windows 免安装单文件版（双击自解压运行，启动稍慢几秒）。
- `lingcut-source-x.x.x.zip`：含 FFmpeg 与内置语音识别模型的完整源码包。

## 从源码运行

环境要求：Windows 10/11、Node.js 20+。

1. 克隆本仓库（源码仓库不含 FFmpeg 二进制和模型文件）：
   - 最简单方式：直接下载 Release 中的 `lingcut-source-*.zip` 完整源码包，已包含 `vendor/ffmpeg` 与内置识别模型；
   - 或将你自己的 `ffmpeg.exe`、`ffprobe.exe` 放入 `vendor/ffmpeg/`，识别模型放入 `vendor/models/`。
2. 安装依赖并启动桌面端：

```bash
npm install
npm run desktop
```

开发模式也可直接双击 `启动Demo.bat`。

## 常用脚本

- `npm run desktop`：构建前端并启动 Electron 独立桌面窗口
- `npm test`：运行共享核心与粗剪逻辑单元测试
- `npm run build:server`：将后端预打包为单文件 JS
- `npm run dist`：构建 Windows 免安装版与安装版（输出到 `release/packages`）

## 目录结构

- `shared/`：前后端共享的工程类型、纯函数 Reducer、历史撤销与粗剪算法
- `server/`：本地后端服务（ASR 语音识别、FFmpeg 导出、草稿持久化、模型接口）
- `web/`：React + Zustand 前端界面
- `desktop/`：Electron 桌面壳与预加载桥
- `skills/`：内置 Skill Markdown 文件
