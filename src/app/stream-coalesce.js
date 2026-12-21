// 流式 delta rAF 合并（评审 M10）：经 chat-stream 的 deps 注入缝包装后端
// chatStream，把逐 token 回调合并到帧级再交给组件 syncView，避免每 token
// 全文 textContent + 读 scrollHeight 强制布局。语义保真：
// - 顺序不变、内容不丢；结束/抛错前先 flush 残余 delta；
// - 错误对象原样抛出（partial/code 不动）；AbortSignal 原样透传；
// - 包装函数保持三参签名，chat-stream 据此判定可取消（length>=3）。
// onStreamingChange 供装配层在流式期间关 aria-live、完成时恢复播报一次。

export function coalesceChatStream(chatStream, { schedule, cancel, onStreamingChange } = {}) {
  const raf = schedule || (fn => requestAnimationFrame(fn));
  const caf = cancel || (id => cancelAnimationFrame(id));
  return async function coalescedChatStream(messages, onDelta, opts) {
    let buffer = '';
    let frame = null;
    const flush = () => {
      if (frame !== null) { caf(frame); frame = null; }
      if (buffer) { const chunk = buffer; buffer = ''; onDelta(chunk); }
    };
    const push = delta => {
      buffer += delta;
      if (frame === null) frame = raf(() => { frame = null; flush(); });
    };
    onStreamingChange?.(true);
    try {
      const full = await chatStream(messages, push, opts);
      flush();
      return full;
    } catch (e) {
      flush(); // 已生成部分先上屏，再让组件走 error/aborted 分支
      throw e;
    } finally {
      if (frame !== null) { caf(frame); frame = null; }
      onStreamingChange?.(false);
    }
  };
}
