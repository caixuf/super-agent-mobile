// 三轨语音混音（2026-12-24 吸收 X 帖成人语音/音效模板机制，
// 只学结构不抄素材/露骨细节）：人声轨为主、动作音效轨同步、
// 环境底噪轨垫底；说话时 ducking 压低副轨防打架；槽位化台词
// （场景×情绪×强度）参数化；动作—音效映射表缓存复用；防重复
// 轮换（变速/变调/间隔）；节奏强度分档递进、收尾淡出不硬切。
// 音效/环境全部 WebAudio 程序合成（无外部素材、无版权问题、
// 干净无背景音乐/多人声/尾音），音量克制不抢戏。私密/普通
// 朗读默认只开极轻环境轨，音效仅命中动作词才触发。

export const MIX_LEVELS = Object.freeze({
  voice: 1.0, sfx: 0.32, ambience: 0.10,
  duckSfx: 0.14, duckAmbience: 0.045, // 人声说话时副轨压到
});

// 动作—音效映射表：关键词 -> 合成音效 id。缓存复用同一
// 合成配方，防每次临场生成延迟/不一致。
export const ACTION_SFX = Object.freeze([
  Object.freeze({ id: 'laugh', words: ['哈哈', '笑', '嘻嘻'], kind: 'chime', base: 880 }),
  Object.freeze({ id: 'sigh', words: ['唉', '叹气', '呼'], kind: 'breath', base: 320 }),
  Object.freeze({ id: 'heartbeat', words: ['心跳', '抱抱', '抱紧', '贴贴', '靠着'], kind: 'heartbeat', base: 72 }),
  Object.freeze({ id: 'kiss', words: ['亲亲', '亲一下', '么么'], kind: 'pop', base: 520 }),
  Object.freeze({ id: 'pat', words: ['摸摸头', '摸头', '揉揉'], kind: 'soft', base: 240 }),
  Object.freeze({ id: 'rain', words: ['下雨', '雨声', '窗外雨'], kind: 'rain', base: 0 }),
  Object.freeze({ id: 'night', words: ['晚安', '夜里', '睡吧', '困了'], kind: 'cricket', base: 4200 }),
  Object.freeze({ id: 'morning', words: ['早安', '早上好', '醒了'], kind: 'chime', base: 660 }),
]);

// 环境轨按时段/场景选：夜虫鸣、雨、清晨鸟鸣（合成）、
// 日间极轻空气底噪。只垫底不抢戏。
export function ambienceFor({ hour = new Date().getHours(), text = '' } = {}) {
  if (/下雨|雨声/.test(text)) return 'rain';
  if (hour >= 22 || hour < 6) return 'night';
  if (hour < 9) return 'morning';
  return 'room';
}

// 槽位化台词：场景×情绪×强度 -> 语气槽（供 TTS 前缀语气词/
// 停顿与混音强度共用，细节由人设/用户偏好填，不写死台词）。
const SLOT_PREFIX = Object.freeze({
  happy: ['嗯~', '嘿嘿，', ''],
  laugh: ['哈哈，', '嘻嘻，', ''],
  shy: ['唔……', '那个……', ''],
  sad: ['唉……', '嗯……', ''],
  surprised: ['欸？', '哇，', ''],
  sleepy: ['唔……', '哈欠……', ''],
  neutral: ['', '', '嗯，'],
});
export function slotLine({ emotion = 'neutral', intensity = 1, variant = 0 } = {}) {
  const pool = SLOT_PREFIX[emotion] || SLOT_PREFIX.neutral;
  return { prefix: pool[Math.abs(variant) % pool.length], intensity: clampIntensity(intensity) };
}
export const clampIntensity = (v) => Math.min(3, Math.max(0, Math.round(Number(v) || 0)));

// 节奏：强度随句序分档递进不突变（相邻句强度差 ≤1），
// 收尾句淡出标记。
export function rhythmPlan(sentences = [], emotions = []) {
  let prev = 1;
  return sentences.map((text, i) => {
    const hot = /[!！~～]/.test(text) || emotions[i] === 'laugh';
    const target = hot ? 2 : emotions[i] === 'sleepy' || emotions[i] === 'sad' ? 0 : 1;
    const intensity = Math.min(prev + 1, Math.max(prev - 1, target));
    prev = intensity;
    return { intensity, fadeOut: i === sentences.length - 1, fadeIn: i === 0 };
  });
}

// 防重复：同音效短间隔不重复触发；轮换变调/变速因子。
export function createAntiRepeat({ minGapMs = 4000, now = () => Date.now() } = {}) {
  const last = new Map(); const counts = new Map();
  return {
    shouldPlay(id) {
      const t = now();
      if (t - (last.get(id) ?? -Infinity) < minGapMs) return false;
      last.set(id, t);
      const n = (counts.get(id) || 0) + 1; counts.set(id, n);
      return true;
    },
    variation(id) {
      const n = counts.get(id) || 1;
      return { rate: 1 + ((n % 3) - 1) * 0.06, detune: ((n % 5) - 2) * 35 };
    },
  };
}

// 逐句混音计划（纯函数可测）：每句 {emotion,intensity,action,
// sfx,ambience,levels,slot,fadeIn,fadeOut}
export function planVoiceCues(sentences = [], { emotions = [], hour, antiRepeat } = {}) {
  const rhythm = rhythmPlan(sentences, emotions);
  return sentences.map((text, i) => {
    const hit = ACTION_SFX.find(a => a.words.some(w => text.includes(w)));
    const sfx = hit && (!antiRepeat || antiRepeat.shouldPlay(hit.id))
      ? { ...hit, ...(antiRepeat ? antiRepeat.variation(hit.id) : { rate: 1, detune: 0 }) }
      : null;
    return {
      index: i, text, emotion: emotions[i] || 'neutral',
      intensity: rhythm[i].intensity, fadeIn: rhythm[i].fadeIn, fadeOut: rhythm[i].fadeOut,
      action: hit?.id || null, sfx,
      ambience: ambienceFor({ hour, text }),
      slot: slotLine({ emotion: emotions[i], intensity: rhythm[i].intensity, variant: i }),
      levels: { ...MIX_LEVELS },
      prosody: prosodyFor({ emotion: emotions[i], text, index: i, intensity: rhythm[i].intensity }),
    };
  });
}

// WebAudio 三轨混音器：voice/sfx/ambience 三条 Gain 汇 master。
// duck(true) 人声说话压副轨，duck(false) 缓升；stop 淡出收尾。
export function createThreeTrackMixer(ctx) {
  if (!ctx?.createGain) return null;
  const master = ctx.createGain(); master.gain.value = 1;
  // 输出电平采样点在 master 之后（真出声证据）：旧实现只在
  // 人声轨前采样，master 被 fadeOutAll 拉到 0 后电平照样
  // 有读数，假 PASS。analyser 串在 master 与 destination 间。
  let outputAnalyser = null;
  try {
    if (ctx.createAnalyser) {
      outputAnalyser = ctx.createAnalyser();
      outputAnalyser.fftSize = 512;
      master.connect(outputAnalyser);
      outputAnalyser.connect(ctx.destination);
    } else master.connect(ctx.destination);
  } catch { outputAnalyser = null; try { master.connect(ctx.destination); } catch {} }
  const mk = (v) => { const g = ctx.createGain(); g.gain.value = v; g.connect(master); return g; };
  const tracks = { voice: mk(MIX_LEVELS.voice), sfx: mk(MIX_LEVELS.sfx), ambience: mk(MIX_LEVELS.ambience) };
  const ramp = (param, to, sec = 0.25) => {
    try {
      param.cancelScheduledValues(ctx.currentTime);
      param.setValueAtTime(param.value, ctx.currentTime);
      param.linearRampToValueAtTime(to, ctx.currentTime + sec);
    } catch { param.value = to; }
  };
  let ambienceNodes = [];
  function stopAmbience(fadeSec = 0.6) {
    const nodes = ambienceNodes; ambienceNodes = [];
    ramp(tracks.ambience.gain, 0, fadeSec);
    setTimeout(() => nodes.forEach(n => { try { n.stop?.(); } catch {} try { n.disconnect?.(); } catch {} }), fadeSec * 1000 + 50);
  }
  function noiseBuffer() {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.5;
    return buf;
  }
  function playSfx(cue) {
    if (!cue?.sfx) return false;
    const { kind, base, rate = 1, detune = 0 } = cue.sfx;
    const t = ctx.currentTime;
    try {
      if (kind === 'rain' || kind === 'breath') {
        const src = ctx.createBufferSource(); src.buffer = noiseBuffer(); src.loop = true;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = kind === 'rain' ? 900 : 500;
        const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.5, t + 0.2);
        g.gain.linearRampToValueAtTime(0, t + (kind === 'rain' ? 2.4 : 0.9));
        src.connect(f); f.connect(g); g.connect(tracks.sfx);
        src.start(); src.stop(t + 2.6);
      } else if (kind === 'heartbeat') {
        [0, 0.28].forEach((off, k) => {
          const o = ctx.createOscillator(); o.type = 'sine';
          o.frequency.setValueAtTime(base * rate, t + off);
          o.frequency.exponentialRampToValueAtTime(45, t + off + 0.16);
          const g = ctx.createGain(); g.gain.setValueAtTime(k ? 0.35 : 0.55, t + off);
          g.gain.exponentialRampToValueAtTime(0.001, t + off + 0.2);
          o.connect(g); g.connect(tracks.sfx); o.start(t + off); o.stop(t + off + 0.25);
        });
      } else {
        const o = ctx.createOscillator(); o.type = kind === 'pop' ? 'sine' : 'triangle';
        o.frequency.value = base * rate; o.detune.value = detune;
        const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(kind === 'cricket' ? 0.05 : 0.22, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
        o.connect(g); g.connect(tracks.sfx); o.start(); o.stop(t + 0.6);
      }
      return true;
    } catch { return false; }
  }
  function startAmbience(kind) {
    stopAmbience(0.15);
    ramp(tracks.ambience.gain, MIX_LEVELS.duckAmbience, 0.8);
    try {
      if (kind === 'rain' || kind === 'room') {
        const src = ctx.createBufferSource(); src.buffer = noiseBuffer(); src.loop = true;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass';
        f.frequency.value = kind === 'rain' ? 1100 : 420;
        src.connect(f); f.connect(tracks.ambience); src.start();
        ambienceNodes = [src];
      } else {
        const o = ctx.createOscillator(); o.type = 'sine';
        o.frequency.value = kind === 'night' ? 4200 : 2400;
        const lfo = ctx.createOscillator(); lfo.frequency.value = kind === 'night' ? 13 : 3;
        const lg = ctx.createGain(); lg.gain.value = 0.012;
        const g = ctx.createGain(); g.gain.value = 0.02;
        lfo.connect(lg); lg.connect(g.gain);
        o.connect(g); g.connect(tracks.ambience); o.start(); lfo.start();
        ambienceNodes = [o, lfo];
      }
      return true;
    } catch { return false; }
  }
  return {
    tracks, master,
    duck(on) {
      ramp(tracks.sfx.gain, on ? MIX_LEVELS.duckSfx : MIX_LEVELS.sfx, 0.18);
      if (ambienceNodes.length) ramp(tracks.ambience.gain, on ? MIX_LEVELS.duckAmbience : MIX_LEVELS.ambience, 0.3);
    },
    playSfx, startAmbience,
    playBreath() { return playSfx({ sfx: { kind: 'breath', base: 320, rate: 0.9, detune: 0 } }); },
    fadeOutAll(sec = 0.5) { ramp(master.gain, 0, sec); stopAmbience(sec); },
    // fadeOutAll 把 master 拉到 0 是收尾动作；mixer 被复用时
    // 下一句播放前必须恢复，否则后续全部静音（真机没声音
    // 根因）。立即取消已排程 ramp 并钉回标称增益。
    restore() {
      const setNow = (param, v) => {
        try {
          param.cancelScheduledValues(ctx.currentTime);
          param.setValueAtTime(v, ctx.currentTime);
        } catch { param.value = v; }
      };
      setNow(master.gain, 1);
      setNow(tracks.voice.gain, MIX_LEVELS.voice);
      setNow(tracks.sfx.gain, MIX_LEVELS.sfx);
      if (ambienceNodes.length) setNow(tracks.ambience.gain, MIX_LEVELS.duckAmbience);
    },
    // master 后真输出电平 {rms, peak}；无 analyser 回 null
    // （不冒充测到）。
    getOutputLevel() {
      if (!outputAnalyser?.getFloatTimeDomainData) return null;
      try {
        const data = new Float32Array(outputAnalyser.fftSize);
        outputAnalyser.getFloatTimeDomainData(data);
        let sum = 0; let peak = 0;
        for (const v of data) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
        return { rms: Math.sqrt(sum / data.length), peak };
      } catch { return null; }
    },
    stop() { stopAmbience(0.2); try { master.disconnect(); } catch {} },
  };
}

// 真人韵律（2026-12-24 用户追加）：情绪波动（逐句语速/音高
// 微变不恒定）、语气停顿（句前停顿随情绪/句长）、呼吸感
// （长句/情绪句前轻吸气）、句尾起伏（问句上扬/陈述下沉/
// 撒娇拖尾）。纯计划函数，云端/Kokoro 共用同一口径。
const PROSODY = Object.freeze({
  happy:     { speed: 1.06, pitch: 2,  pause: 180 },
  laugh:     { speed: 1.10, pitch: 3,  pause: 150 },
  shy:       { speed: 0.92, pitch: 1,  pause: 420 },
  sad:       { speed: 0.88, pitch: -2, pause: 520 },
  angry:     { speed: 1.04, pitch: -1, pause: 220 },
  surprised: { speed: 1.08, pitch: 4,  pause: 260 },
  sleepy:    { speed: 0.85, pitch: -2, pause: 600 },
  thinking:  { speed: 0.94, pitch: 0,  pause: 480 },
  troubled:  { speed: 0.93, pitch: -1, pause: 450 },
  neutral:   { speed: 1.0,  pitch: 0,  pause: 240 },
});
export function prosodyFor({ emotion = 'neutral', text = '', index = 0, intensity = 1 } = {}) {
  const base = PROSODY[emotion] || PROSODY.neutral;
  // 情绪波动：相邻句交替微扰，避免每句同速同调的机器感
  const wave = index === 0 ? 0 : index % 2 === 0 ? 1 : -1;
  const speedFactor = +(base.speed + wave * 0.02 * intensity).toFixed(3);
  const pitchShift = base.pitch + (intensity >= 2 ? wave : 0);
  const tail = /[?？]$/.test(text.trim()) ? 'rise'
    : /[~～…]$/.test(text.trim()) || emotion === 'shy' ? 'soft-fall'
    : /[!！]$/.test(text.trim()) ? 'bright-fall' : 'fall';
  return {
    speedFactor, pitchShift, tail,
    pauseBeforeMs: index === 0 ? 0 : base.pause + Math.min(300, text.length * 4),
    breath: index > 0 && (text.length >= 18 || ['shy', 'sad', 'sleepy', 'laugh'].includes(emotion)),
  };
}
