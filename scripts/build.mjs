import { cpSync, rmSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('src', 'dist', { recursive: true });
cpSync('assets', 'dist/assets', { recursive: true });
// 本地 embedding 运行时 + 模型（预装进 App，离线可用；模型文件不进 git）
const ortDist = 'node_modules/onnxruntime-web/dist';
if (existsSync(ortDist)) {
  mkdirSync('dist/vendor', { recursive: true });
  for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'])
    copyFileSync(`${ortDist}/${f}`, `dist/vendor/${f}`);
}
const model = 'models/bge-small-zh-v1.5/onnx/model_quantized.onnx';
if (existsSync(model)) {
  mkdirSync('dist/models', { recursive: true });
  copyFileSync(model, 'dist/models/model_quantized.onnx');
  copyFileSync('models/bge-small-zh-v1.5/vocab.txt', 'dist/models/vocab.txt');
  console.log('embedding model bundled (24MB)');
} else {
  console.log('WARN embedding model missing, hash fallback only');
}
console.log('build ok -> dist/');
