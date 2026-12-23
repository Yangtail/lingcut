import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

fs.mkdirSync('dist-server', { recursive: true });
await build({
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: 'dist-server/server.cjs',
  external: [
    '@huggingface/transformers',
    '@resvg/resvg-js',
    'onnxruntime-node',
    'sharp',
  ],
  logLevel: 'info',
});
console.log('Server bundle written:', path.resolve('dist-server/server.cjs'));
