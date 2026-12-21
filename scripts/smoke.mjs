import { existsSync, readFileSync } from 'node:fs';
const need = ['dist/index.html', 'dist/style.css', 'dist/app.js', 'dist/api.js', 'dist/assets/xiaotao-card.jpg', 'dist/assets/nova-hero.jpg'];
for (const f of need) if (!existsSync(f)) { console.error('missing', f); process.exit(1); }
const html = readFileSync('dist/index.html', 'utf8');
for (const s of ['小桃', '今日待办', 'screen-chat', 'data-theme']) if (!html.includes(s)) { console.error('missing marker', s); process.exit(1); }
console.log('smoke PASS', need.length, 'files');
