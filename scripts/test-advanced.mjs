import { _electron as electron } from 'playwright-core';
import path from 'node:path';

const app = await electron.launch({ args: ['.'], timeout: 60000, env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.waitForSelector('[data-testid="home-create-draft"]'); await page.click('[data-testid="home-create-draft"]'); await page.waitForSelector('[data-testid="import-btn"]');
  await page.click('button:has-text("示例A")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 1, { timeout: 60000 });
  await page.click('button:has-text("示例B")');
  await page.waitForFunction(() => document.querySelectorAll('.asset-card').length >= 2, { timeout: 60000 });

  // 左边缘修剪：左移入点往右拉 2s（+128px）
  const clip0 = page.locator('.clip-video[data-clip-id]').first();
  const hl = clip0.locator('.clip-handle.left');
  const box = await hl.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 128, box.y + 20, { steps: 12 });
  await page.mouse.up();
  console.log('trim-left result (expect left 128px, width ~896px):', await clip0.evaluate((el) => `${el.style.left} / ${el.style.width}`));

  // 跨轨道拖动：把主轨第二个片段（彩条 12s）拖到上方的画中画轨（V2）
  const lanes = page.locator('.tl-lane');
  const mainLane = lanes.nth(2); // 字幕轨0, 画中画1, 主轨2, 音频3
  const pipLane = lanes.nth(1);
  const mainClips = mainLane.locator('.clip-video[data-clip-id]');
  const secondClip = mainClips.nth(1);
  const sc = await secondClip.boundingBox();
  const pipBox = await pipLane.boundingBox();
  // 主轨第二段可能延伸到屏幕右侧外，先缩小缩放比例（点“适应”）
  await page.click('button:has-text("适应")');
  await page.waitForTimeout(300);
  const sc2 = await mainLane.locator('.clip-video[data-clip-id]').nth(1).boundingBox();
  const pipBox2 = await pipLane.boundingBox();
  await page.mouse.move(sc2.x + 40, sc2.y + sc2.height / 2);
  await page.mouse.down();
  await page.mouse.move(pipBox2.x + 180, pipBox2.y + pipBox2.height / 2, { steps: 16 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  console.log('PiP lane video clips count (expect 1):', await pipLane.locator('.clip-video[data-clip-id]').count());

  // 添加字幕到主轨片段
  await mainLane.locator('.clip-video[data-clip-id]').first().click();
  await page.click('.quick-chip:has-text("加字幕")');
  await page.waitForSelector('[data-testid="draft-card"]');
  await page.click('[data-testid="apply-draft"]');
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.resolve('_demo_screenshots/07-final-rich.png') });
  console.log('final screenshot saved');
} finally {
  await app.close();
}
