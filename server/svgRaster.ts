import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { THUMB_DIR, shortHash } from './paths';

/**
 * FFmpeg 精简版不带 SVG 解码器。若送给 FFmpeg 的是 SVG 贴纸，先离线渲染成带透明通道的 PNG。
 * 原 SVG 文件保持不动，界面预览仍使用矢量原图。
 */
export function resolveFfmpegInputPath(filePath: string): string {
  if (!filePath.toLowerCase().endsWith('.svg')) return filePath;
  const stat = fs.statSync(filePath);
  const out = path.join(THUMB_DIR, `svg_${shortHash(`${filePath}:${stat.mtimeMs}:v1`)}.png`);
  if (fs.existsSync(out)) return out;
  const svg = fs.readFileSync(filePath, 'utf8');
  const resvg = new Resvg(svg, {
    background: 'rgba(0,0,0,0)',
    font: { loadSystemFonts: true, defaultFontFamily: 'Microsoft YaHei' },
  });
  const png = resvg.render().asPng();
  fs.writeFileSync(out, png);
  return out;
}
