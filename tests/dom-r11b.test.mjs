// R11 线 2（安全）结构性断言：备份帽常量单源（R11-3④）。
// storage 定义 BACKUP_MAX_OUTER_BYTES，settings-backup UI 引用，
// 不再两处手写 16MiB 防漂移。行为口径（超帽拒绝/字节判）由
// dom-r10b 覆盖，此处只钉单源结构。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BACKUP_MAX_OUTER_BYTES } from '../src/modules/storage.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('R11-3 备份帽常量单源：storage 定义、settings-backup 引用无手写数值', () => {
  assert.equal(BACKUP_MAX_OUTER_BYTES, 16 * 1024 * 1024);
  const ui = readFileSync(join(root, 'src/components/settings-backup.js'), 'utf8');
  assert.match(ui, /import \{ BACKUP_MAX_OUTER_BYTES \} from '\.\.\/modules\/storage\.js'/,
    'settings-backup 必须引用 storage 单源常量');
  assert.ok(!/16 \* 1024 \* 1024/.test(ui),
    'settings-backup 不许再手写 16MiB 数值（漂移源）');
  const storage = readFileSync(join(root, 'src/modules/storage.js'), 'utf8');
  assert.equal((storage.match(/16 \* 1024 \* 1024/g) || []).length, 1,
    'storage 内 16MiB 只许定义一处');
});
