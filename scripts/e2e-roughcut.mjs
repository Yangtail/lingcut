import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const outDir = path.resolve('_demo_screenshots');
fs.mkdirSync(outDir, { recursive: true });
const errors = [];
const createdDraftIds = new Set();
const createdExports = new Set();

const app = await electron.launch({ args: ['.'], timeout: 60000, env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
let failed = false;
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(`console: ${m.text()}`);
  });
  await page.setViewportSize({ width: 1520, height: 940 });
  await page.evaluate(() => {
    localStorage.removeItem('lingcut.layout.v3');
    localStorage.removeItem('lingcut.leftMode');
    localStorage.removeItem('lingcut.previewMode');
    localStorage.setItem('lingcut.settings', JSON.stringify({ provider: 'demo', baseUrl: '', apiKey: '', model: '' }));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="home-demo-talk-btn"]', { timeout: 15000 });

  // 1. 首页做减法验证：无素材管理入口，有示例口播主按钮
  const assetsNavCount = await page.locator('[data-testid="nav-assets"]').count();
  if (assetsNavCount !== 0) throw new Error('首页仍显示素材管理导航，减法未生效');
  await page.screenshot({ path: path.join(outDir, 'roughcut-01-home.png') });
  console.log('✔ 首页口播粗剪定位与做减法官验通过');

  // 2. 一键载入示例口播（首次已缓存过 demo mp4，直接秒开）
  await page.click('[data-testid="home-demo-talk-btn"]');
  await page.waitForSelector('[data-testid="rc-transcript-list"] .rc-seg-row', { timeout: 60000 });
  const draftId = await page.evaluate(() => fetch('/api/drafts').then((r) => r.json()).then((d) => d.drafts[0].id));
  createdDraftIds.add(draftId);
  const segCount = await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row').count();
  console.log('示例口播文稿句数:', segCount);
  if (segCount < 10) throw new Error(`示例文稿句数异常: ${segCount}`);

  // 2b. 字幕已自动铺到字幕轨，且右键字幕可编辑并与文稿双向同步
  const initialCapItems = await page.locator('.clip-caption').count();
  if (initialCapItems < 10) throw new Error(`字幕轨上未自动生成字幕片段: ${initialCapItems}`);
  await page.locator('.clip-caption').first().click({ button: 'right' });
  await page.click('[data-testid="clip-menu-edit-caption"]');
  await page.waitForSelector('.mini-modal input', { timeout: 5000 });
  await page.fill('.mini-modal input', '改过的第一句字幕');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.mini-modal', { state: 'detached', timeout: 5000 });
  const seg0Text = await page.locator('[data-testid="rc-transcript-list"] .rc-seg-text').first().innerText();
  if (!seg0Text.includes('改过的第一句字幕')) throw new Error(`字幕块改字未同步到文稿: ${seg0Text}`);
  console.log('✔ 字幕自动铺到字幕轨与右键编辑双向同步验证通过');

  // 2c. 标记右键菜单删除
  await page.click('[data-testid="btn-marker"]');
  await page.waitForTimeout(250);
  const pinsBefore = await page.locator('.tl-marker-pin').count();
  if (!pinsBefore) throw new Error('打标记后时间轴未出现标记旗子');
  await page.locator('.tl-marker-pin').first().click({ button: 'right' });
  await page.waitForSelector('[data-testid="marker-context-menu"]', { timeout: 5000 });
  await page.click('[data-testid="marker-menu-delete"]');
  await page.waitForFunction((n) => document.querySelectorAll('.tl-marker-pin').length < n, pinsBefore, { timeout: 5000 });
  console.log('✔ 标记右键菜单删除验证通过');

  // 点击第 2 句文稿 → 只定位不强行播放并高亮；点 ▶ 才试听，Esc 可退出试听
  await page.waitForTimeout(450);
  await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row').nth(1).click();
  await page.waitForTimeout(350);
  const activeRows = await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row.is-active').count();
  if (!activeRows) throw new Error('点击文稿句后未高亮定位句');
  await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row').nth(1).locator('button[title*="试听这一句"]').click();
  await page.waitForSelector('.review-preview-banner.audit', { timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('.review-preview-banner.audit', { state: 'detached', timeout: 5000 });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(outDir, 'roughcut-02-script.png') });
  console.log('✔ 文稿单击定位、▶ 试听与 Esc 退出验证通过');

  // 2d. 「更多工具」下拉不被遮挡、开关与外部点击关闭
  await page.click('[data-testid="more-tools-btn"]');
  await page.waitForSelector('[data-testid="more-tools-menu"]', { timeout: 5000 });
  const occluded = await page.evaluate(() => {
    const menu = document.querySelector('[data-testid="more-tools-menu"]');
    const btn = document.querySelector('[data-testid="btn-freeze"]');
    const r = btn.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { inside: menu.contains(hit), pos: getComputedStyle(menu).position, menuBottom: menu.getBoundingClientRect().bottom, vh: window.innerHeight };
  });
  if (!occluded.inside || occluded.pos !== 'fixed' || occluded.menuBottom > occluded.vh) {
    throw new Error(`更多工具菜单仍被遮挡或定位异常: ${JSON.stringify(occluded)}`);
  }
  // 点击拉伸变速开关一次再关回来，验证菜单项真实可用且点击后收起
  await page.click('[data-testid="btn-stretch-retime"]');
  await page.waitForSelector('[data-testid="more-tools-menu"]', { state: 'detached' });
  await page.click('[data-testid="more-tools-btn"]');
  await page.click('[data-testid="btn-stretch-retime"]');
  await page.click('[data-testid="more-tools-btn"]');
  await page.mouse.click(700, 500); // 外部点击
  await page.waitForSelector('[data-testid="more-tools-menu"]', { state: 'detached' });
  console.log('✔ 更多工具菜单 Portal 层级防遮挡与开关交互验证通过');

  // 3. 本地免费扫描：停顿 + 口癖 + 重复句
  await page.click('[data-testid="rc-scan-btn"]');
  await page.waitForSelector('[data-testid="rc-suggestion-list"] [data-testid="rc-sg-card"]', { timeout: 15000 });
  const sgStats = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('[data-testid="rc-sg-card"]'));
    return {
      total: cards.length,
      silence: document.querySelectorAll('.kind-silence').length,
      filler: document.querySelectorAll('.kind-filler').length,
      repeat: document.querySelectorAll('.kind-repeat').length,
      checked: cards.filter((c) => c.querySelector('input[type=checkbox]')?.checked).length,
    };
  });
  console.log('本地扫描建议统计:', JSON.stringify(sgStats));
  if (sgStats.silence < 2 || sgStats.filler < 1 || sgStats.repeat < 1) {
    throw new Error(`建议类型覆盖不足（期望有停顿、口癖、重复）: ${JSON.stringify(sgStats)}`);
  }
  // 整卡点击切换勾选验证（点卡片标签文字切换，再点回恢复）
  const firstCard = page.locator('[data-testid="rc-sg-card"]').first();
  const cb = firstCard.locator('input[type="checkbox"]');
  const initChecked = await cb.isChecked();
  await firstCard.locator('.rc-sg-label').click();
  const toggledChecked = await cb.isChecked();
  if (toggledChecked === initChecked) throw new Error('点击建议卡片未切换勾选状态');
  await firstCard.locator('.rc-sg-label').click();
  // 带上下文试听按钮
  await page.locator('[data-testid="rc-audition-btn"]').first().click();
  await page.waitForSelector('.review-preview-banner.audit', { timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('.review-preview-banner.audit', { state: 'detached', timeout: 5000 });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(outDir, 'roughcut-03-suggestions.png') });
  console.log('✔ 本地扫描揪出停顿/口癖/重复句 + 整卡勾选切换验证通过');

  // 4. 预演剪后效果（不动时间轴，自动跳过删减）
  await page.click('[data-testid="rc-preview-cuts"]');
  await page.waitForSelector('.review-preview-banner', { timeout: 5000 });
  await page.waitForTimeout(900);
  await page.click('.review-preview-banner button:has-text("退出预演")');
  console.log('✔ 预演剪后效果模式验证通过');

  // 5. 应用删减 → 时间轴变短，出现已删区间与已删文稿行
  await page.click('[data-testid="rc-apply-btn"]');
  await page.waitForTimeout(500);
  await page.click('[data-testid="rc-tab-deleted"]');
  await page.waitForSelector('[data-testid="rc-deleted-card"]', { timeout: 5000 });
  const deletedBeforeRestore = await page.locator('[data-testid="rc-deleted-card"]').count();
  await page.click('[data-testid="rc-tab-script"]');
  const deletedSegRows = await page.locator('#root .rc-seg-row.is-deleted').count();
  console.log('应用后已删区间数:', deletedBeforeRestore, '文稿已删行数:', deletedSegRows);
  if (deletedBeforeRestore < 2 || deletedSegRows < 1) throw new Error('应用删减后未产生预期的已删区间/已删文稿');

  // 6. 单条恢复验证
  await page.click('[data-testid="rc-tab-deleted"]');
  await page.locator('[data-testid="rc-deleted-card"] .rc-restore-one').first().click();
  await page.waitForTimeout(300);
  const deletedAfterRestore = await page.locator('[data-testid="rc-deleted-card"]').count();
  if (deletedAfterRestore >= deletedBeforeRestore) throw new Error(`单条恢复未生效: ${deletedBeforeRestore} -> ${deletedAfterRestore}`);
  console.log('✔ 删减应用与单条恢复验证通过');

  // 7. 手动删一句 + Ctrl+Z 一步撤回验证
  await page.click('[data-testid="rc-tab-script"]');
  const beforeManualDel = await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row.is-deleted').count();
  await page.locator('[data-testid="rc-transcript-list"] [data-testid^="rc-del-seg-"]').nth(2).click();
  await page.waitForTimeout(300);
  const afterManualDel = await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row.is-deleted').count();
  if (afterManualDel <= beforeManualDel) throw new Error('手动删句未让该行进入已删状态');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  const afterUndo = await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row.is-deleted').count();
  if (afterUndo !== beforeManualDel) throw new Error(`Ctrl+Z 撤回删句失败: before=${beforeManualDel}, after=${afterUndo}`);
  console.log('✔ 手动删句与 Ctrl+Z 一步撤回验证通过');

  // 8. 面板收拢窄条与呼出（箭头设计）
  await page.click('[data-testid="collapse-chat-btn"]');
  await page.waitForSelector('[data-testid="chat-rail-expand"]', { timeout: 5000 });
  await page.click('[data-testid="chat-rail-expand"]');
  await page.waitForSelector('[data-testid="rc-scan-btn"]', { timeout: 5000 });
  console.log('✔ 文稿面板箭头收拢/呼出验证通过');

  // 9. 导出对齐后的 SRT 字幕 + 粗剪 MP4
  await page.click('[data-testid="export-btn"]');
  await page.waitForSelector('[data-testid="export-srt-btn"]');
  await page.click('[data-testid="export-srt-btn"]');
  await page.waitForSelector('[data-testid="srt-saved-path"]', { timeout: 10000 });
  const srtPathText = await page.locator('[data-testid="srt-saved-path"]').innerText();
  const m = srtPathText.match(/([A-Za-z]:\\[^\n]+?\.srt)/);
  if (!m || !fs.existsSync(m[1])) throw new Error(`SRT 文件未在磁盘生成: ${srtPathText}`);
  const srtBuf = fs.readFileSync(m[1]);
  if (srtBuf[0] !== 0xef || srtBuf[1] !== 0xbb) throw new Error('SRT 缺少 UTF-8 BOM，Windows 剪辑软件易乱码');
  const srtText = srtBuf.toString('utf8');
  if (!srtText.includes('-->')) throw new Error('SRT 内容没有时间行');
  createdExports.add(m[1]);
  console.log('✔ SRT 字幕导出（带 BOM、新时间轴对齐）验证通过');

  await page.click('[data-testid="start-export"]');
  await page.waitForSelector('.export-result.ok', { timeout: 180000 });
  const outPathText = await page.locator('.export-result.ok .out-path').innerText();
  if (!fs.existsSync(outPathText)) throw new Error(`粗剪 MP4 未生成: ${outPathText}`);
  createdExports.add(outPathText);
  await page.screenshot({ path: path.join(outDir, 'roughcut-04-export.png') });
  console.log('✔ 粗剪 MP4 导出验证通过:', path.basename(outPathText));
  await page.keyboard.press('Escape');
  const leftoverJobs = fs.readdirSync(path.resolve('.cache/jobs')).filter((n) => n.startsWith('job-'));
  if (leftoverJobs.length) throw new Error(`导出后临时工作目录未清理: ${leftoverJobs.join(',')}`);
  console.log('✔ 导出临时目录自动清理验证通过');

  // 10. 本地真实 Whisper 语音识别按钮（模型已缓存在 .cache/models，直接离线跑）
  await page.click('[data-testid="rc-asr-base"]');
  await page.waitForSelector('[data-testid="rc-asr-progress"]', { timeout: 5000 });
  await page.waitForSelector('[data-testid="rc-asr-progress"]', { state: 'detached', timeout: 120000 });
  await page.waitForTimeout(500);
  await page.click('[data-testid="rc-tab-script"]');
  const asrSegCount = await page.locator('[data-testid="rc-transcript-list"] .rc-seg-row').count();
  console.log('UI 内本地 Whisper 识别句数:', asrSegCount);
  if (asrSegCount < 8) throw new Error(`UI 内语音识别句数异常: ${asrSegCount}`);
  const asrCapCount = await page.locator('.clip-caption').count();
  if (asrCapCount < 8) throw new Error(`语音识别后字幕轨未铺字幕片段: ${asrCapCount}`);

  // 11. 自动保存验证（1.2s 防抖后读草稿 JSON 确认 transcript 落盘）
  await page.waitForFunction(() => document.querySelector('.save-status')?.textContent?.includes('已自动保存'), { timeout: 8000 });
  await page.waitForTimeout(1500);
  const savedDraft = await page.evaluate((id) => fetch(`/api/drafts/${id}`).then((r) => r.json()), draftId);
  if (!Array.isArray(savedDraft.doc?.transcript) || !savedDraft.doc.transcript.length) {
    throw new Error('草稿自动保存后未持久化 transcript 文稿');
  }
  console.log('✔ 文稿随草稿自动保存验证通过');

  await page.screenshot({ path: path.join(outDir, 'roughcut-05-final.png') });

  // 11. 对话模式切换与 Diff 提案预览确认（保留旧聊天框能力）
  await page.click('[data-testid="left-mode-chat"]');
  await page.waitForSelector('aside[data-area="对话区"] textarea', { timeout: 5000 });
  await page.click('.quick-chip:has-text("掐头 1 秒")');
  await page.waitForSelector('[data-testid="draft-card"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="preview-stage"]', { timeout: 5000 });
  await page.screenshot({ path: path.join(outDir, 'dual-mode-chat-diff.png') });
  await page.click('[data-testid="apply-draft"]');
  await page.waitForSelector('[data-testid="draft-card"]', { state: 'detached', timeout: 5000 });
  await page.click('[data-testid="left-mode-rough"]');
  await page.waitForSelector('[data-testid="rc-scan-btn"]', { timeout: 5000 });
  console.log('✔ 文稿/对话切换与 AI 草案预览应用验证通过');

  // 12. 画布模式：拖素材进画布 + 在画布内拖动素材位置
  await page.click('[data-testid="preview-mode-canvas"]');
  await page.waitForSelector('[data-testid="preview-stage"]', { timeout: 5000 });
  const poolVisibleNow = await page.locator('[data-testid="media-pool"]').count();
  if (!poolVisibleNow) await page.click('button:has-text("展开素材栏")');
  await page.waitForSelector('[data-testid="media-pool"]', { timeout: 5000 });
  await page.click('.pool-tabs button:has-text("本草稿素材")');

  const beforeLayers = await page.locator('[data-preview-layer="media"]').count();
  await page.evaluate(() => {
    const source = document.querySelector('[data-testid="media-pool"] .asset-card.draggable-card');
    const stage = document.querySelector('[data-testid="preview-stage"]');
    const r = stage.getBoundingClientRect();
    const clientX = r.left + r.width * 0.56;
    const clientY = r.top + r.height * 0.36;
    const dt = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    stage.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY }));
    stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY }));
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.waitForTimeout(500);
  const afterLayers = await page.locator('[data-preview-layer="media"]').count();
  if (afterLayers <= beforeLayers) throw new Error(`素材拖入画布后未出现叠加层: before=${beforeLayers}, after=${afterLayers}`);

  // 单击选中画布内该素材，再按住拖动
  const layerBox = page.locator('[data-preview-layer="media"]').first();
  await layerBox.click();
  await page.waitForTimeout(150);
  const b0 = await layerBox.boundingBox();
  await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(b0.x + b0.width / 2 + i * 12, b0.y + b0.height / 2 + i * 7);
  }
  await page.mouse.up();
  await page.waitForTimeout(250);
  const b1 = await layerBox.boundingBox();
  const dx = b1.x - b0.x;
  const dy = b1.y - b0.y;
  console.log('画布内拖动位移:', { dx: Math.round(dx), dy: Math.round(dy) });
  if (dx < 45 || dx > 80 || dy < 24 || dy > 52) throw new Error(`画布拖动未跟手: dx=${dx}, dy=${dy}`);
  await page.screenshot({ path: path.join(outDir, 'dual-mode-canvas-drag.png') });
  console.log('✔ 素材拖入画布与画布内自由拖动验证通过');

  console.log('全部口播粗剪 E2E 断言通过！页面错误数:', errors.length);
} catch (err) {
  failed = true;
  console.error('E2E 失败:', err);
} finally {
  try {
    const win = await app.firstWindow();
    for (const id of createdDraftIds) {
      await win.evaluate((draftId) => fetch(`/api/drafts/${draftId}`, { method: 'DELETE' }), id).catch(() => undefined);
    }
  } catch { /* ignore */ }
  await app.close().catch(() => undefined);
  for (const p of createdExports) {
    try { fs.unlinkSync(p); } catch { /* ignore */ }
  }
  if (errors.length) {
    console.log('捕获的页面报错:');
    for (const e of errors) console.log('  ', e);
  }
  if (failed || errors.length) process.exit(1);
}
process.exit(0);
