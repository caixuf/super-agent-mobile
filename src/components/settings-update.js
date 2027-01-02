// 设置页「版本与更新」二级页（app-update）：当前版本一眼可见
// （用户 2026-12-22 问过怎么看版本）、一键查 GitHub Release、
// 有新版直接下载并拉系统安装器覆盖装，记录不丢。逻辑在
// modules/app-update.js，本文件只渲染+转发。诚实口径：安卓
// 不允许静默安装，最后系统弹窗要点一下确认；没给「安装未知
// 应用」权限会先跳系统设置，回来点「继续安装」不重下。
import { el } from './primitives.js';
import {
  cachedUpdateResult, checkForUpdate, currentAppVersion, downloadAndInstall,
  hasUpdateBridge, installDownloaded, updatePresentation,
} from '../modules/app-update.js';

export function mountUpdateSection({ toast } = {}) {
  const section = el('section', 'settings__update');
  // 设计稿 v2 屏17：居中图标+名字+版本，检查更新列表行
  const aboutHead = el('div', 'settings__about-head');
  const aboutTile = el('span', 'settings__about-tile', '桃');
  const aboutName = el('b', 'settings__about-name', '小桃');
  const versionLine = el('p', 'settings__update-version', '正在读当前版本…');
  aboutHead.append(aboutTile, aboutName, versionLine);
  const hint = el('p', 'settings__hint',
    '新版发布在 GitHub，这里点一下就能查、能下、能装，'
    + '不用再去浏览器下载安装包。覆盖安装聊天和记忆都在；'
    + '最后系统会弹确认窗，点一下「更新」就行。');
  const status = el('p', 'settings__hint');
  status.setAttribute('role', 'status');
  const notes = el('pre', 'settings__update-notes');
  notes.hidden = true;
  const bar = el('div', 'settings__update-bar');
  const barFill = el('i');
  bar.append(barFill);
  bar.hidden = true;

  const checkBtn = el('button', 'settings__btn settings__btn--primary', '检查更新');
  checkBtn.type = 'button';
  const installBtn = el('button', 'settings__btn settings__btn--primary', '下载并安装新版');
  installBtn.type = 'button';
  installBtn.hidden = true;
  const resumeBtn = el('button', 'settings__btn', '权限开好了，继续安装');
  resumeBtn.type = 'button';
  resumeBtn.hidden = true;
  const btnRow = el('div', 'settings__btn-row');
  btnRow.append(checkBtn, installBtn, resumeBtn);

  section.append(aboutHead, btnRow, status, notes, bar, hint);

  let current = null; // {versionName, versionCode, canInstall} | null
  let pending = null; // checkForUpdate 的 update 结果
  let busy = false;

  function say(text) { status.textContent = text; }

  // 渲染一次检查结论（真查/缓存共用）。文案派生在 app-update 的
  // updatePresentation：缓存时安装钮明说「缓存的 vX（多久前查到，
  // 可能不是最新）」，检查钮与安装钮不混淆，过期缓存不冒充最新。
  function renderResult(r) {
    const pres = updatePresentation(r, { currentVersion: current?.versionName });
    checkBtn.textContent = pres.checkLabel;
    if (r.status === 'update') {
      pending = r;
      say(hasUpdateBridge()
        ? pres.headline
        : `${pres.headline}（在安卓 App 里打开这里才能直接装。）`);
      if (r.notes) {
        notes.textContent = r.notes.slice(0, 1200);
        notes.hidden = false;
      } else notes.hidden = true;
      installBtn.textContent = pres.installLabel;
      installBtn.hidden = !hasUpdateBridge();
    } else {
      pending = null;
      installBtn.hidden = true;
      notes.hidden = true;
      say(pres.headline);
    }
  }

  async function refresh() {
    current = await currentAppVersion();
    versionLine.textContent = current
      ? `当前版本 v${current.versionName}`
      : '当前版本：网页版（装 App 后这里能看版本号）';
    // 进页先展示上次缓存结论（零请求，不耗 GitHub 额度）；
    // 没有缓存才提示点检查。被限流时这里看到的也是明说的旧结果。
    const cached = cachedUpdateResult({
      currentVersion: current?.versionName,
    });
    if (cached) renderResult(cached);
    else if (!hasUpdateBridge()) {
      say('自升级在安卓 App 里用；这里只能查有没有新版。');
    }
  }

  checkBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    checkBtn.disabled = true;
    installBtn.hidden = true;
    notes.hidden = true;
    say('正在对一下 GitHub 最新版…');
    try {
      // TTL 内/限流静默期 checkForUpdate 直接回缓存结论并明说，
      // 这里不另设闸，文案以 cacheNote 为准。
      const r = await checkForUpdate({ currentVersion: current?.versionName });
      renderResult(r);
    } finally {
      busy = false;
      checkBtn.disabled = false;
    }
  });

  installBtn.addEventListener('click', async () => {
    if (busy || !pending) return;
    busy = true;
    installBtn.disabled = true;
    checkBtn.disabled = true;
    bar.hidden = false;
    barFill.style.width = '0%';
    const pres = updatePresentation(pending, { currentVersion: current?.versionName });
    const what = pres.fromCache
      ? `缓存的 v${pending.latest}（可能不是最新）` : `v${pending.latest}`;
    say(`正在下载${what}…`);
    try {
      const r = await downloadAndInstall(pending.asset, (p) => {
        if (p?.percent >= 0) {
          barFill.style.width = `${p.percent}%`;
          say(`正在下载${what}… ${p.percent}%`);
        }
      });
      if (r?.needsPermission) {
        say('还差一步：刚跳到系统设置，把「允许安装未知应用」打开，'
          + '回来点「权限开好了，继续安装」，不用重下。');
        resumeBtn.hidden = false;
      } else {
        say('下载好了，系统安装窗已经弹出，点「更新」覆盖装，记录都在。');
        toast?.('新版下载好了，点系统弹窗更新');
      }
    } catch (e) {
      say(e?.message || '下载没成，再试一次');
    } finally {
      busy = false;
      installBtn.disabled = false;
      checkBtn.disabled = false;
    }
  });

  resumeBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    resumeBtn.disabled = true;
    try {
      const r = await installDownloaded();
      if (r?.needsPermission) {
        say('权限还没打开：在系统设置里允许小桃安装未知应用，再回来点。');
      } else {
        resumeBtn.hidden = true;
        say('系统安装窗已经弹出，点「更新」覆盖装，记录都在。');
      }
    } catch (e) {
      say(e?.message || '没装上，再试一次');
    } finally {
      busy = false;
      resumeBtn.disabled = false;
    }
  });

  refresh();
  return {
    el: section, refresh,
    version: async () => (await currentAppVersion())?.versionName || '',
  };
}
