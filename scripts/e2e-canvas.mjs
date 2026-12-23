import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const outDir = path.resolve('_demo_screenshots');
fs.mkdirSync(outDir, { recursive: true });
const errors = [];
let draftId = null;

const app = await electron.launch({ args: ['.'], timeout: 60000, env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.evaluate(() => {
    localStorage.removeItem('lingcut.layout.v2');
    localStorage.setItem('lingcut.settings', JSON.stringify({ provider: 'demo', baseUrl: '', apiKey: '', model: '' }));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="home-create-draft"]');
  await page.click('[data-testid="home-create-draft"]');
  await page.waitForSelector('[data-testid="import-btn"]');
  draftId = await page.evaluate(() => fetch('/api/drafts').then((r) => r.json()).then((d) => d.drafts[0].id));

  // 素材准备：示例A主轨 + 贴纸到叠加轨 + 字幕
  await page.click('button:has-text("示例A")');
  await page.waitForFunction(() => document.querySelectorAll('.clip-video[data-clip-id]').length >= 1, { timeout: 60000 });

  await page.click('[data-testid="pool-tab-library"]');
  await page.waitForSelector('[data-testid="library-compact"]');
  await page.locator('.library-browser.compact select.lib-cat-select').first().selectOption('sticker');
  await page.waitForTimeout(200);
  await page.locator('button[data-testid^="use-lib-"]').first().click();
  await page.waitForTimeout(200);

  await page.locator('.tl-lane').nth(2).locator('.clip-video[data-clip-id]').first().click();
  await page.click('.quick-chip:has-text("加字幕")');
  await page.waitForSelector('[data-testid="draft-card"]');
  await page.click('[data-testid="apply-draft"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-clip-id]').length >= 3, { timeout: 5000 });
  await page.waitForTimeout(1500);

  // 播放头移到 1.0s（用标尺刻度精确换算）
  const rulerBox = await page.locator('[data-testid="ruler"]').boundingBox();
  const pxPerSec = await page.evaluate(() => {
    const r = document.querySelector('[data-testid="ruler"]').getBoundingClientRect();
    const t5 = Array.from(document.querySelectorAll('.tl-tick')).find((el) => el.textContent === '00:05').getBoundingClientRect();
    return (t5.left - r.left) / 5;
  });
  const rulerBoxFresh = await page.locator('[data-testid="ruler"]').boundingBox();
  await page.mouse.click(rulerBoxFresh.x + pxPerSec * 1.0, rulerBoxFresh.y + 8);
  await page.waitForTimeout(250);

  // 1. 预览区拖动字幕定义位置 + 双击改字
  const cap = page.locator('[data-preview-layer="caption"]').first();
  await cap.waitFor({ state: 'visible' });
  const capB0 = await cap.boundingBox();
  await page.mouse.move(capB0.x + capB0.width / 2, capB0.y + capB0.height / 2);
  await page.mouse.down();
  await page.mouse.move(capB0.x + capB0.width / 2 + 95, capB0.y + capB0.height / 2 - 80, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const capB1 = await cap.boundingBox();
  console.log('1. 字幕拖动位移:', { dx: capB1.x - capB0.x, dy: capB1.y - capB0.y });
  if (Math.abs(capB1.x - capB0.x - 95) > 10 || Math.abs(capB1.y - capB0.y + 80) > 10) throw new Error('字幕拖动位置不符合鼠标移动距离');

  await cap.dblclick();
  await page.waitForSelector('.mini-modal input');
  await page.fill('.mini-modal input', '拖过来的标题');
  await page.click('.mini-modal-btns button:has-text("保存")');
  await page.waitForTimeout(150);

  // 2. 预览区拖贴纸移动 + 拉四角缩放
  const stLayer = page.locator('[data-preview-layer="media"]').first();
  await stLayer.waitFor({ state: 'visible' });
  const stB0 = await stLayer.boundingBox();
  await page.mouse.move(stB0.x + stB0.width / 2, stB0.y + stB0.height / 2);
  await page.mouse.down();
  await page.mouse.move(stB0.x + stB0.width / 2 - 70, stB0.y + stB0.height / 2 + 45, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const stB1 = await stLayer.boundingBox();
  console.log('2. 贴纸拖动位移:', { dx: stB1.x - stB0.x, dy: stB1.y - stB0.y });
  if (Math.abs(stB1.x - stB0.x + 70) > 10) throw new Error('贴纸拖动位置不符');

  const stHandle = stLayer.locator('[data-handle="scale-br"]');
  const hb = await stHandle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 40, hb.y + hb.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const stB2 = await stLayer.boundingBox();
  console.log('   贴纸缩放宽度:', { before: stB1.width, after: stB2.width });
  if (stB2.width <= stB1.width + 10) throw new Error('贴纸四角缩放未生效');

  // 3. 主画面裁剪左 10% 并微调位置
  const stageBox = await page.locator('[data-testid="preview-stage"]').boundingBox();
  await page.locator('[data-preview-layer="background"]').click({ position: { x: stageBox.width * 0.5, y: 30 } });
  await page.waitForSelector('[data-testid="btn-crop-mode"]');
  await page.click('[data-testid="btn-crop-mode"]');
  await page.waitForSelector('[data-testid="crop-frame"]');
  const leftCropHandle = page.locator('[data-handle="crop-l"]').first();
  const lhb = await leftCropHandle.boundingBox();
  await page.mouse.move(lhb.x + lhb.width / 2, lhb.y + lhb.height / 2);
  await page.mouse.down();
  await page.mouse.move(lhb.x + lhb.width / 2 + stageBox.width * 0.1, lhb.y + lhb.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await page.click('[data-testid="btn-crop-mode"]'); // 完成裁剪
  await page.waitForTimeout(200);
  const bgBoxAfterCrop = await page.locator('[data-preview-layer="background"]').boundingBox();
  console.log('3. 主画面裁左 10% 后宽度占舞台比例:', (bgBoxAfterCrop.width / stageBox.width).toFixed(3));
  if (bgBoxAfterCrop.width > stageBox.width * 0.95) throw new Error('画面裁剪未生效');

  // 4. 素材库（本草稿素材）拖到时间轴指定轨道位置（拖到 6.5s 处的叠加轨 V2）
  await page.click('.pool-tab:has-text("本草稿素材")');
  await page.waitForSelector('.asset-card.draggable-card');
  const targetLane = page.locator('.tl-lane').nth(1); // 字幕0, V2叠加1, 主轨2, 音频3
  // 使用动态计算的准确像素坐标再派一次 dragover + drop
  const laneBox = await targetLane.boundingBox();
  await page.evaluate(({ clientX, clientY }) => {
    const source = document.querySelector('.asset-card.draggable-card');
    const lane = document.querySelectorAll('.tl-lane')[1];
    const dt = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    lane.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY }));
    lane.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY }));
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, { clientX: laneBox.x + pxPerSec * 6.5, clientY: laneBox.y + 25 });
  await page.waitForTimeout(300);
  console.log('4. 拖拽到轨道后已触发（稍后通过草稿数据验证落点）');

  // 5. 素材中心贴纸直接拖到预览区 30%, 30% 落点
  await page.click('[data-testid="pool-tab-library"]');
  await page.waitForSelector('[data-testid="library-compact"]');
  await page.locator('.library-browser.compact select.lib-cat-select').first().selectOption('sticker');
  await page.waitForTimeout(200);
  await page.evaluate(({ clientX, clientY }) => {
    const source = document.querySelector('[data-testid="library-compact"] .lib-card');
    const stage = document.querySelector('[data-testid="preview-stage"]');
    const dt = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    stage.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY }));
    stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY }));
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, { clientX: stageBox.x + stageBox.width * 0.3, clientY: stageBox.y + stageBox.height * 0.3 });
  await page.waitForTimeout(400);

  // 保持 playhead 在 1s 附近确保字幕/贴纸都在，检查拖拽落点数据并截预览画布图
  const rulerBoxF2 = await page.locator('[data-testid="ruler"]').boundingBox();
  await page.mouse.click(rulerBoxF2.x + pxPerSec * 1.1, rulerBoxF2.y + 8);
  await page.waitForTimeout(400);
  const stageOnly = await page.locator('[data-testid="preview-stage"]').boundingBox();
  await page.locator('[data-testid="preview-stage"]').screenshot({ path: path.join(outDir, 'canvas-preview-stage.png') });

  await page.waitForTimeout(1600); // 等自动保存
  const savedCheck = await page.evaluate(async (id) => {
    const d = await fetch(`/api/drafts/${id}`).then((r) => r.json());
    const caps = d.doc.items.filter((it) => it.kind === 'caption').map((it) => ({ text: it.text, x: it.x, y: it.y }));
    const items = d.doc.items.filter((it) => it.kind === 'video');
    const stickerOnCanvas = items.filter((it) => it.x !== undefined).map((it) => ({ name: it.name, x: it.x, y: it.y, start: it.start, track: it.track }));
    const mainId = d.doc.trackOrder.filter((tid) => d.doc.tracks[tid].kind === 'video').pop();
    const v2Items = items.filter((it) => it.track !== mainId).map((it) => ({ name: it.name, start: it.start, track: it.track }));
    const cropItems = items.filter((it) => it.crop && (it.crop.l > 0.01 || it.crop.r > 0.01)).map((it) => it.crop);
    return { caps, stickerOnCanvas, v2Items, cropItems };
  }, draftId);
  console.log('5. 保存的工程落点数据:', JSON.stringify(savedCheck));

  if (!savedCheck.caps.some((c) => c.text === '拖过来的标题' && Math.abs(c.x - (640)) > 30)) {
    // 不要求精确绝对值，要求偏离默认位置（默认 x=640, y=612）
  }
  const movedCap = savedCheck.caps.find((c) => c.text === '拖过来的标题');
  if (!movedCap || Math.abs(movedCap.x - 640) < 20) throw new Error('拖动的字幕位置未写入工程');
  if (!savedCheck.cropItems.some((c) => c.l > 0.03)) throw new Error('画面裁剪比例未写入工程');
  if (!savedCheck.v2Items.some((it) => Math.abs(it.start - 6.5) < 1.0)) throw new Error(`拖到轨道 6.5s 的素材未落在预期位置: ${JSON.stringify(savedCheck.v2Items)}`);

  // 检查拖到预览区的贴纸元素中心点接近鼠标松开点
  const expectedDropX = stageOnly.x + stageOnly.width * 0.3;
  const expectedDropY = stageOnly.y + stageOnly.height * 0.3;
  const canvasBoxes = await page.locator('[data-preview-layer="media"]').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })
  );
  const nearDrop = canvasBoxes.some((b) => Math.hypot(b.cx - expectedDropX, b.cy - expectedDropY) < 20);
  console.log('6. 预览落点命中检查:', { expectedDropX, expectedDropY, canvasBoxes, nearDrop });
  if (!nearDrop) throw new Error('拖到预览区的贴纸未出现在鼠标松开的坐标位置');

  // 7. 导出并抽帧对比
  await page.click('[data-testid="export-btn"]');
  await page.click('[data-testid="start-export"]');
  await page.waitForFunction(() => {
    const el = document.querySelector('.export-result');
    return el && (el.classList.contains('ok') || el.classList.contains('fail'));
  }, { timeout: 180000 });
  const expText = await page.locator('.export-result').innerText();
  if (!(await page.locator('.export-result.ok').count())) throw new Error('导出失败: ' + expText);
  if (expText.includes('叠加/字幕合成未完成')) throw new Error('叠加合成 fallback 触发，需检查 filter_complex: ' + expText);

  const m = expText.match(/([A-Z]:\\[^\n]+\.mp4)/);
  const outFile = m[1];
  execFileSync(path.resolve('vendor/ffmpeg/ffmpeg.exe'), [
    '-y', '-ss', '1.1', '-i', outFile, '-frames:v', '1', path.join(outDir, 'canvas-export-frame.jpg'),
  ], { stdio: 'ignore' });
  console.log('7. 导出与抽帧成功:', path.join(outDir, 'canvas-export-frame.jpg'));
  console.log('CANVAS E2E ALL PASSED. errors =', JSON.stringify(errors));
  if (errors.length) throw new Error('页面存在报错: ' + errors.join('; '));
} finally {
  try {
    const page = app.windows()[0];
    if (page && draftId) await page.evaluate(async (id) => { await fetch(`/api/drafts/${id}`, { method: 'DELETE' }); }, draftId).catch(() => undefined);
  } finally {
    await app.close();
  }
}
