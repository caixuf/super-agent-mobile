// app-icon —— 桌面图标可换（v1.1）：activity-alias 四款。
// 小桃粉白（默认）/ 御姐金线 / 极简爱心 / 低调纯色。切换走原生
// AppIcon 插件 PackageManager.setComponentEnabledSetting（先启用
// 目标 alias 再禁用其余，DONT_KILL_APP）；桌面刷新可能有延迟、
// 个别桌面会重启 App，文案明说。Web/无原生桥时明说不支持，
// 不假装切换成功。当前选择本地持久化 + 原生回读对账。

export const APP_ICONS = Object.freeze([
  { id: 'xiaotao', name: '小桃粉白', sub: '默认 · 粉白小桃', src: 'assets/icons/xiaotao.png' },
  { id: 'yujie', name: '御姐金线', sub: '酒红鎏金侧影', src: 'assets/icons/yujie.png' },
  { id: 'heart', name: '极简爱心', sub: '墨黑爱心星光', src: 'assets/icons/heart.png' },
  { id: 'plain', name: '低调纯色', sub: '粉白渐变淡爱心', src: 'assets/icons/plain.png' },
]);
export const APP_ICON_KEY = 'sa_app_icon_v1';

export function isAppIconId(id) {
  return APP_ICONS.some(i => i.id === id);
}
export function appIconName(id) {
  return APP_ICONS.find(i => i.id === id)?.name || id;
}

function nativePlugin() {
  try {
    return globalThis.Capacitor?.Plugins?.AppIcon || null;
  } catch { return null; }
}

export function savedAppIcon(storage) {
  try {
    const v = (storage || globalThis.localStorage)?.getItem(APP_ICON_KEY);
    return isAppIconId(v) ? v : 'xiaotao';
  } catch { return 'xiaotao'; }
}

/** 当前图标：原生回读优先（真源），无桥回落本地记录。 */
export async function currentAppIcon() {
  const plugin = nativePlugin();
  if (plugin?.getIcon) {
    try {
      const r = await plugin.getIcon();
      if (isAppIconId(r?.icon)) return r.icon;
    } catch { /* 回落本地记录 */ }
  }
  return savedAppIcon();
}

/**
 * 切换桌面图标。返回 {icon, native:true}；无原生桥抛错明说
 * （设置页/聊天回执据此说人话，不假成功）。
 */
export async function setAppIcon(id) {
  if (!isAppIconId(id)) throw new Error(`没有这个图标：${id}`);
  const plugin = nativePlugin();
  if (!plugin?.setIcon) {
    throw new Error('换图标要在 App 里操作，当前环境没有原生桥，桌面图标没动');
  }
  const r = await plugin.setIcon({ icon: id });
  try { globalThis.localStorage?.setItem(APP_ICON_KEY, id); } catch { /* 记录失败不回滚原生切换 */ }
  return { icon: r?.icon || id, native: true };
}
