import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const outDir = path.resolve('_demo_screenshots');
fs.mkdirSync(outDir, { recursive: true });

const app = await electron.launch({
  args: ['.'],
  cwd: process.cwd(),
  timeout: 60000,
  env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
});

const errors = [];
let page;
try {
  page = await app.firstWindow({ timeout: 60000 });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.waitForSelector('[data-testid="home-create-draft"]'); await page.click('[data-testid="home-create-draft"]'); await page.waitForSelector('[data-testid="import-btn"]', { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(outDir, '01-initial.png') });
  console.log('step 1: initial window ok, title=', await page.title());

  // 生成示例 A、B
  await page.click('button:has-text("示例A")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 1, { timeout: 60000 });
  await page.click('button:has-text("示例B")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 2, { timeout: 60000 });
  await page.waitForTimeout(800);
  const clipCountBefore = await page.locator('.tl-lane [data-clip-id]').count();
  console.log('step 2: assets=', await page.locator('.asset-card').count(), 'timeline clips=', clipCountBefore);

  // 选中第一个主轨视频片段，触发 AI 字幕方案
  const firstClip = page.locator('.clip-video[data-clip-id]').first();
  await firstClip.click();
  await page.click('.quick-chip:has-text("加字幕")');
  await page.waitForSelector('[data-testid="draft-card"]', { timeout: 15000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, '02-ai-diff-preview.png') });
  console.log('step 3: AI draft card visible');

  await page.click('[data-testid="apply-draft"]');
  await page.waitForSelector('[data-testid="draft-card"]', { state: 'detached', timeout: 5000 });
  const captionClips = await page.locator('.clip-caption').count();
  console.log('step 4: draft applied, caption clips=', captionClips);

  // 测试删除 + 撤销
  const mainBeforeDel = await page.locator('.clip-video[data-clip-id]').count();
  await firstClip.click();
  await page.click('.quick-chip:has-text("删掉选中片段")');
  await page.waitForSelector('[data-testid="draft-card"]');
  await page.click('[data-testid="apply-draft"]');
  await page.waitForTimeout(200);
  const mainAfterDel = await page.locator('.clip-video[data-clip-id]').count();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  const mainAfterUndo = await page.locator('.clip-video[data-clip-id]').count();
  console.log('step 5: delete/undo main clips =', { mainBeforeDel, mainAfterDel, mainAfterUndo });

  // 播放头切分
  await page.click('.tl-lane .clip-video[data-clip-id] >> nth=0');
  await page.evaluate(() => {
    // 点击标尺中段把播放头移到片段内部
  });
  const rulerBox = await page.locator('[data-testid="ruler"]').boundingBox();
  await page.mouse.click(rulerBox.x + 64 * 3.5, rulerBox.y + 12);
  await page.click('.quick-chip:has-text("在播放头切分")');
  await page.waitForSelector('[data-testid="draft-card"]');
  await page.click('[data-testid="apply-draft"]');
  await page.waitForTimeout(200);
  console.log('step 6: split at playhead, total clips now=', await page.locator('.tl-lane [data-clip-id]').count());

  // 测试自由轨道添加
  const rowsBefore = await page.locator('.tl-track-row').count();
  await page.click('[data-testid="add-video-track"]');
  const rowsAfter = await page.locator('.tl-track-row').count();
  console.log('step 7: tracks', { rowsBefore, rowsAfter });

  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, '03-timeline-edited.png') });

  // 导出成片
  await page.click('[data-testid="export-btn"]');
  await page.click('[data-testid="start-export"]');
  await page.waitForFunction(() => {
    const el = document.querySelector('.export-result');
    return el && (el.classList.contains('ok') || el.classList.contains('fail'));
  }, { timeout: 180000 });
  const exportOk = await page.locator('.export-result.ok').count();
  const exportText = await page.locator('.export-result').innerText();
  console.log('step 8: export result =', exportOk, exportText);
  await page.screenshot({ path: path.join(outDir, '04-export-result.png') });
  if (!exportOk) throw new Error('导出未成功: ' + exportText);

  await page.click('button:has-text("预览成片")');
  await page.waitForTimeout(1800);
  await page.screenshot({ path: path.join(outDir, '05-preview-exported.png') });

  console.log('console/page errors:', JSON.stringify(errors));
} finally {
  await app.close();
}
