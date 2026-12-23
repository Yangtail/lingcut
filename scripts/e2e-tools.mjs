import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const outDir = path.resolve('_demo_screenshots');
fs.mkdirSync(outDir, { recursive: true });
const errors = [];
let currentDraftId = null;

const app = await electron.launch({ args: ['.'], timeout: 60000, env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.evaluate(() => { localStorage.removeItem('lingcut.layout.v2'); localStorage.setItem('lingcut.settings', JSON.stringify({ provider: 'demo', baseUrl: '', apiKey: '', model: '' })); });
  await page.reload();
  await page.waitForSelector('[data-testid="home-create-draft"]');
  await page.click('[data-testid="home-create-draft"]');
  await page.waitForSelector('[data-testid="import-btn"]');

  currentDraftId = await page.evaluate(() => fetch('/api/drafts').then((r) => r.json()).then((d) => d.drafts[0].id));

  // 1. 工具已从顶栏移到编辑区工具栏
  const topbarHasTools = await page.locator('.topbar .tools-segment, .topbar .toggle-pills').count();
  const editToolbarCount = await page.locator('[data-testid="timeline"] [data-testid="edit-toolbar"]').count();
  console.log('1. 工具整合到编辑区:', { topbarHasTools, editToolbarCount });
  if (topbarHasTools !== 0 || editToolbarCount !== 1) throw new Error('工具位置整合未生效');

  // 添加示例A
  await page.click('button:has-text("示例A")');
  await page.waitForFunction(() => document.querySelectorAll('.clip-video[data-clip-id]').length >= 1, { timeout: 60000 });
  await page.click('button:has-text("适应")');

  // 2. 主动裁剪：鼠标点片段中间位置切一刀
  await page.click('[data-testid="mode-manual-cut"]');
  const clip0 = page.locator('.clip-video[data-clip-id]').first();
  const cb = await clip0.boundingBox();
  await page.mouse.click(cb.x + 64 * 4, cb.y + cb.height / 2); // pxPerSec 可能因适应变化，改用宽度比例
  await page.waitForTimeout(200);
  // 若上面没切中（宽度不足），直接用点击位置中点补一次确保测试确定性
  let clipsAfterManual = await page.locator('.clip-video[data-clip-id]').count();
  if (clipsAfterManual === 1) {
    await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2);
    await page.waitForTimeout(200);
    clipsAfterManual = await page.locator('.clip-video[data-clip-id]').count();
  }
  console.log('2. 主动裁剪切开后片段数:', clipsAfterManual);
  if (clipsAfterManual < 2) throw new Error('主动裁剪未切分片段');
  await page.screenshot({ path: path.join(outDir, 'tools-01-manual-cut.png') });

  // 3. 自动裁剪：播放到哪切到哪
  await page.click('[data-testid="mode-select"]');
  await page.evaluate(() => { document.querySelector('.timeline-scroll').scrollLeft = 0; });
  await page.click('[data-testid="ruler"]', { position: { x: 10, y: 12 } });
  await page.click('[data-testid="mode-auto-cut"]');
  await page.selectOption('.auto-cut-config select', '0.5');
  await page.waitForTimeout(2300);
  await page.click('[data-testid="mode-select"]'); // 停止自动裁剪
  const clipsAfterAuto = await page.locator('.clip-video[data-clip-id]').count();
  console.log('3. 自动裁剪后的片段数:', clipsAfterAuto);
  if (clipsAfterAuto <= clipsAfterManual) throw new Error('自动裁剪没有产生新的切分');

  // 4. 定格：在片段上插入 2 秒定格并拉长定格段边缘
  await page.click('button:has-text("适应")');
  await page.waitForTimeout(200);
  const cFirst = page.locator('.clip-video[data-clip-id]').first();
  const fb = await cFirst.boundingBox();
  // 把播放头移到第一段内部偏中位置
  const rulerBox = await page.locator('[data-testid="ruler"]').boundingBox();
  const cLeftInRuler = fb.x - rulerBox.x;
  await page.mouse.click(rulerBox.x + cLeftInRuler + Math.min(60, fb.width * 0.35), rulerBox.y + 8);
  await page.waitForTimeout(150);
  await page.click('[data-testid="btn-freeze"]');
  await page.waitForSelector('.tag-freeze', { state: 'attached' });
  const fzClip = page.locator('.clip-video[data-clip-id]').filter({ has: page.locator('.tag-freeze') }).first();
  const fzBeforeW = await fzClip.evaluate((el) => el.getBoundingClientRect().width);
  // 右边缘拉长 1.5s 让后方自动让位
  const rh = fzClip.locator('.clip-handle.right');
  const rhb = await rh.boundingBox();
  const laneLeft = (await page.locator('.tl-lane').nth(2).boundingBox()).x;
  void laneLeft;
  await page.mouse.move(rhb.x + rhb.width / 2, rhb.y + rhb.height / 2);
  await page.mouse.down();
  await page.mouse.move(rhb.x + rhb.width / 2 + 45, rhb.y + rhb.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const fzAfterW = await fzClip.evaluate((el) => el.getBoundingClientRect().width);
  console.log('4. 定格插入与边缘拉长:', { fzBeforeW, fzAfterW });
  if (fzAfterW <= fzBeforeW + 20) throw new Error('定格片段边缘手动拉伸失败');

  // 5. 拉伸变速模式：拖普通片段右边缘拉长 -> 变慢放
  await page.click('[data-testid="btn-stretch-retime"]');
  const normalClip = page.locator('.clip-video[data-clip-id]').filter({ hasNot: page.locator('.tag-freeze') }).first();
  // 缩放确保右边缘手柄在屏幕内可见
  const nb = await normalClip.boundingBox();
  if (nb.x + nb.width > 1480) {
    await page.evaluate(() => {
      const slider = document.querySelector('.zoom-slider');
    });
    await page.locator('.zoom-slider').fill('28');
    await page.waitForTimeout(200);
  }
  const targetClip = page.locator('.clip-video[data-clip-id]').filter({ hasNot: page.locator('.tag-freeze') }).first();
  const handle = targetClip.locator('.clip-handle.right');
  const hb = await handle.boundingBox();
  const wBeforeStretch = (await targetClip.boundingBox()).width;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 50, hb.y + hb.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.click('[data-testid="btn-stretch-retime"]');
  await page.waitForTimeout(200);
  const wAfterStretch = (await targetClip.boundingBox()).width;
  console.log('5. 拉伸变速右拉宽度变化:', { wBeforeStretch, wAfterStretch });
  await page.screenshot({ path: path.join(outDir, 'tools-02-freeze-stretch.png') });

  // 6. 标记：快捷键 M 添加、单击跳转、双击改名，并验证写入草稿 JSON
  await page.click('[data-testid="mode-select"]');
  await page.keyboard.press('m');
  await page.waitForSelector('.tl-marker-pin');
  const pin = page.locator('.tl-marker-pin').first().click({ clickCount: 2 });
  await page.waitForSelector('.mini-modal input');
  await page.fill('.mini-modal input', '高光时刻');
  await page.click('.mini-modal-btns button:has-text("保存")');
  await page.waitForTimeout(1500); // 等自动保存落盘
  const markerInDraft = await page.evaluate(async (id) => {
    const d = await fetch(`/api/drafts/${id}`).then((r) => r.json());
    return (d.doc.markers || []).map((m) => m.label);
  }, currentDraftId);
  console.log('6. 草稿中持久化的标记:', markerInDraft);
  if (!markerInDraft.includes('高光时刻')) throw new Error('标记未随草稿自动保存到磁盘');

  // 7. 倒放：生成倒放缓存视频并替换片段
  const beforeRevAssets = await page.evaluate(async (id) => {
    const d = await fetch(`/api/drafts/${id}`).then((r) => r.json());
    return d.doc.assets.length;
  }, currentDraftId);
  // 选中一个普通的正放片段（非定格）
  await page.locator('.clip-video[data-clip-id]').filter({ hasNot: page.locator('.tag-freeze') }).first().click();
  await page.click('[data-testid="btn-reverse"]');
  await page.waitForSelector('.tag-rev', { state: 'attached', timeout: 60000 });
  await page.waitForTimeout(1600); // 等自动保存
  const revInfo = await page.evaluate(async (id) => {
    const d = await fetch(`/api/drafts/${id}`).then((r) => r.json());
    const revClip = d.doc.items.find((it) => it.reversed);
    const revAsset = revClip ? d.doc.assets.find((a) => a.id === revClip.assetId) : null;
    return { hasRev: Boolean(revClip), assetName: revAsset?.name, path: revAsset?.path };
  }, currentDraftId);
  console.log('7. 倒放片段替换与资产:', revInfo);
  if (!revInfo.hasRev || !revInfo.path || !fs.existsSync(revInfo.path)) throw new Error('倒放素材未生成或路径不存在');
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(outDir, 'tools-03-freeze-marker-reverse.png') });

  // 8. 导出带定格+倒放+标记工程验证 FFmpeg 不报错
  await page.click('[data-testid="export-btn"]');
  await page.click('[data-testid="start-export"]');
  await page.waitForFunction(() => {
    const el = document.querySelector('.export-result');
    return el && (el.classList.contains('ok') || el.classList.contains('fail'));
  }, { timeout: 180000 });
  const okCount = await page.locator('.export-result.ok').count();
  const expText = await page.locator('.export-result').innerText();
  if (!okCount) throw new Error('含定格/倒放的工程导出失败: ' + expText);
  const outPathMatch = expText.match(/([A-Z]:\\[^\n]+\.mp4)/);
  if (outPathMatch) {
    const probe = execFileSync(path.resolve('vendor/ffmpeg/ffprobe.exe'), ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', outPathMatch[1]], { encoding: 'utf8' });
    console.log('8. 导出成功，FFprobe 验证:', probe.trim().replace(/\s+/g, ' ').slice(0, 200));
  } else {
    console.log('8. 导出成功:', expText.slice(0, 150));
  }

  console.log('E2E TOOLS ALL PASSED. errors =', JSON.stringify(errors));
  if (errors.length) throw new Error('页面存在报错: ' + errors.join('; '));
} finally {
  try {
    const page = app.windows()[0];
    if (page && currentDraftId) {
      await page.evaluate(async (id) => {
        await fetch(`/api/drafts/${id}`, { method: 'DELETE' });
      }, currentDraftId).catch(() => undefined);
    }
  } finally {
    await app.close();
  }
}
