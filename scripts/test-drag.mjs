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

  const measure = () => page.evaluate(() => {
    const lane = document.querySelector('.clip-video').parentElement.getBoundingClientRect();
    const ruler = document.querySelector('[data-testid="ruler"]').getBoundingClientRect();
    const ph = document.querySelector('[data-testid="playhead-line"]').getBoundingClientRect();
    const tick5 = Array.from(document.querySelectorAll('.tl-tick')).find((el) => el.textContent === '00:05').getBoundingClientRect();
    return { laneLeft: lane.left, rulerLeft: ruler.left, phLeft: ph.left, tick5Left: tick5.left };
  });

  // move playhead to 5s via clicking ruler at 5s
  const rb = await page.locator('[data-testid="ruler"]').boundingBox();
  await page.mouse.click(rb.x + 5 * 64, rb.y + 10);
  await page.waitForTimeout(100);
  const m0 = await measure();
  console.log('alignment at scroll 0:', m0, 'playhead==tick5 diff=', (m0.phLeft - m0.tick5Left).toFixed(2), 'ruler==lane diff=', (m0.rulerLeft - m0.laneLeft).toFixed(2));

  // drag first clip body by +5s toward second clip (expect snap or non-overlap shift)
  const clip0 = page.locator('.clip-video[data-clip-id]').first();
  const c0box = await clip0.boundingBox();
  await page.mouse.move(c0box.x + 60, c0box.y + c0box.height / 2);
  await page.mouse.down();
  await page.mouse.move(c0box.x + 60 + 60, c0box.y + c0box.height / 2, { steps: 8 });
  await page.waitForTimeout(100);
  const midStyleLeft = await clip0.evaluate((el) => el.style.left);
  await page.mouse.up();
  console.log('after drag clip0 style.left =', midStyleLeft, 'undo depth changed -> press Ctrl+Z');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  console.log('after 1x Ctrl+Z clip0 style.left =', await clip0.evaluate((el) => el.style.left));

  // trim right handle by -2s (2s * 64px = 128px leftwards)
  const handleR = clip0.locator('.clip-handle.right');
  const hr = await handleR.boundingBox();
  await page.mouse.move(hr.x + hr.width / 2, hr.y + hr.height / 2);
  await page.mouse.down();
  await page.mouse.move(hr.x - 128, hr.y + hr.height / 2, { steps: 10 });
  await page.mouse.up();
  console.log('after trim-right clip0 width style =', await clip0.evaluate((el) => el.style.width), '(expect ~896px from 1024px)');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  console.log('after trim undo width style =', await clip0.evaluate((el) => el.style.width));

  // marquee select both main track clips
  const laneBox = await page.locator('.tl-lane').nth(2).boundingBox();
  await page.mouse.move(laneBox.x + 10, laneBox.y + 3);
  await page.mouse.down();
  await page.mouse.move(laneBox.x + 1900, laneBox.y + laneBox.height - 3, { steps: 12 });
  await page.mouse.up();
  console.log('marquee selected chips count (or main track clip selected):', await page.evaluate(() => document.querySelectorAll('.clip.selected').length));

  await page.screenshot({ path: path.resolve('_demo_screenshots/06-after-manual-ops.png') });
} finally {
  await app.close();
}
