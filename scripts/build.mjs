import { cpSync, rmSync, mkdirSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('src', 'dist', { recursive: true });
cpSync('assets', 'dist/assets', { recursive: true });
console.log('build ok -> dist/');
