import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'lingcut-pkg-user-'));

const exePath = path.resolve('release/packages/win-unpacked/LingCut.exe');
if (!fs.existsSync(exePath)) throw new Error(`找不到打包后的程序：${exePath}`);

const errors = [];
const createdDraftIds = new Set();
let exportedFile = null;

console.log('启动打包后的应用:', exePath);
const app = await electron.launch({ executablePath: exePath, args: [`--user-data-dir=${testUserData}`], timeout: 120000 });
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(`console: ${m.text()}`);
  });
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.waitForSelector('[data-testid="home-demo-talk-btn"]', { timeout: 60000 });
  await page.evaluate(() => {
    localStorage.removeItem('lingcut.layout.v3');
    localStorage.removeItem('lingcut.leftMode');
    localStorage.removeItem('lingcut.previewMode');
  });
  await page.reload();
  await page.waitForSelector('[data-testid="home-demo-talk-btn"]', { timeout: 30000 });
  console.log('✔ 打包应用首页加载成功');

  // 1. 示例素材在打包用户目录下全新生成（首次生成约 20~30 秒）
  await page.click('[data-testid="home-demo-talk-btn"]');
  await page.waitForSelector('[data-testid="rc-transcript-list"] .rc-seg-row', { timeout: 120000 });
  const draftId = await page.evaluate(() => fetch('/api/drafts').then((r) => r.json()).then((d) => d.drafts[0].id));
  createdDraftIds.add(draftId);

  const appDataDraft = path.join(testUserData, 'data', 'drafts', `${draftId}.json`);
  if (!fs.existsSync(appDataDraft)) throw new Error(`草稿未写入系统用户目录: ${appDataDraft}`);
  console.log('✔ 打包模式示例生成与草稿落盘到 AppData 验证通过:', appDataDraft);

  // 2. 本地规则粗剪
  await page.click('[data-testid="rc-scan-btn"]');
  await page.waitForSelector('[data-testid="rc-suggestion-list"] [data-testid="rc-sg-card"]', { timeout: 20000 });
  const sgCount = await page.locator('[data-testid="rc-sg-card"]').count();
  if (sgCount < 10) throw new Error(`打包应用本地扫描建议过少: ${sgCount}`);
  await page.click('[data-testid="rc-apply-btn"]');
  await page.waitForTimeout(400);
  console.log('✔ 打包应用本地删减建议与应用验证通过（建议数:', sgCount, '）');

  // 3. 本地 Whisper ASR（打包 node_modules 中的 onnxruntime / transformers 解析测试）
  await page.click('[data-testid="rc-asr-base"]');
  await page.waitForSelector('[data-testid="rc-asr-progress"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="rc-asr-progress"]', { state: 'detached', timeout: 300000 });
  await page.click('[data-testid="rc-tab-script"]');
  const asrCount = await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row').count();
  if (asrCount < 8) throw new Error(`打包应用语音识别结果异常: ${asrCount}`);
  console.log('✔ 打包应用本地 Whisper 模型下载/缓存与识别验证通过（句数:', asrCount, '）');

  // 4. 打包环境导出粗剪 MP4（验证 FFmpeg 路径、字幕烧录、userData/exports 输出）
  const expRes = await page.evaluate(async () => {
    const d = await fetch('/api/drafts').then((r) => r.json());
    const full = await fetch(`/api/drafts/${d.drafts[0].id}`).then((r) => r.json());
    const r = await fetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: full.doc }),
    });
    return r.json();
  });
  if (!expRes.ok || !expRes.outputPath || !fs.existsSync(expRes.outputPath)) {
    throw new Error(`打包应用导出失败: ${JSON.stringify(expRes)}`);
  }
  exportedFile = expRes.outputPath;
  if (!expRes.outputPath.startsWith(testUserData)) {
    throw new Error(`导出文件未落在用户目录 exports 下: ${expRes.outputPath}`);
  }
  console.log('✔ 打包应用导出带字幕粗剪 MP4 验证通过:', path.basename(expRes.outputPath));

  if (errors.length) throw new Error(`捕获到页面报错: ${errors.join(' | ')}`);
  console.log('=== 打包版 EXE 全部冒烟测试通过，0 页面报错 ===');
} finally {
  try {
    const page = await app.firstWindow();
    for (const id of createdDraftIds) {
      await page.evaluate((draftId) => fetch(`/api/drafts/${draftId}`, { method: 'DELETE' }), id).catch(() => undefined);
    }
  } catch { /* ignore */ }
  await app.close().catch(() => undefined);
  if (exportedFile) {
    try { fs.unlinkSync(exportedFile); } catch { /* ignore */ }
  }
  try { fs.rmSync(testUserData, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(0);
