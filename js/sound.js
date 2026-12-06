// 雨音と効果音を Web Audio でその場で合成する（音のファイルは使わない）

let ctx = null;
let master = null;
let rainBus = null;
let seBus = null;
let rainNodes = null;
let dripTimer = null;

const state = {
  muted: false,
  rainOn: true,
  seOn: true,
};

export function configure({ muted, rainOn, seOn }) {
  if (muted !== undefined) state.muted = muted;
  if (rainOn !== undefined) state.rainOn = rainOn;
  if (seOn !== undefined) state.seOn = seOn;
  apply();
}

export function getState() {
  return { ...state };
}

// 最初のタップで呼ぶ（ブラウザは操作の前に音を鳴らせないため）
export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = state.muted ? 0 : 1;
    master.connect(ctx.destination);
    rainBus = ctx.createGain();
    rainBus.gain.value = 0;
    rainBus.connect(master);
    seBus = ctx.createGain();
    seBus.gain.value = 0.55;
    seBus.connect(master);
  }
  if (ctx.state === 'suspended') ctx.resume();
  apply();
}

function apply() {
  if (!ctx) return;
  const t = ctx.currentTime;
  master.gain.cancelScheduledValues(t);
  master.gain.setTargetAtTime(state.muted ? 0 : 1, t, 0.05);
  seBus.gain.setTargetAtTime(state.seOn ? 0.55 : 0, t, 0.02);
  if (state.rainOn && !state.muted) startRain();
  else stopRain();
}

// 画面が裏に回ったら止め、戻ったら再開する
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) ctx.suspend();
  else ctx.resume();
});

function noiseBuffer(seconds, brown = false) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    } else {
      data[i] = white;
    }
  }
  return buffer;
}

function startRain() {
  if (rainNodes) {
    rainBus.gain.setTargetAtTime(0.5, ctx.currentTime, 0.8);
    return;
  }
  // さあっという細かい雨
  const hiss = ctx.createBufferSource();
  hiss.buffer = noiseBuffer(4);
  hiss.loop = true;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 900;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 5200;
  const hissGain = ctx.createGain();
  hissGain.gain.value = 0.05;
  hiss.connect(hp).connect(lp).connect(hissGain).connect(rainBus);

  // 遠くの低いざわめき
  const rumble = ctx.createBufferSource();
  rumble.buffer = noiseBuffer(5, true);
  rumble.loop = true;
  const rlp = ctx.createBiquadFilter();
  rlp.type = 'lowpass';
  rlp.frequency.value = 500;
  const rumbleGain = ctx.createGain();
  rumbleGain.gain.value = 0.12;
  rumble.connect(rlp).connect(rumbleGain).connect(rainBus);

  // 音量のゆらぎ
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.015;
  lfo.connect(lfoGain).connect(hissGain.gain);

  hiss.start();
  rumble.start();
  lfo.start();
  rainNodes = { hiss, rumble, lfo };
  rainBus.gain.setValueAtTime(0, ctx.currentTime);
  rainBus.gain.setTargetAtTime(0.5, ctx.currentTime, 0.8);
  scheduleDrip();
}

// ぽつ、ぽつ、という雨だれ
function scheduleDrip() {
  clearTimeout(dripTimer);
  dripTimer = setTimeout(() => {
    if (!rainNodes || !ctx) return;
    if (ctx.state === 'running') {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const f = 1400 + Math.random() * 2600;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.05);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.008 + Math.random() * 0.018, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      osc.connect(g).connect(rainBus);
      osc.start(t);
      osc.stop(t + 0.09);
    }
    scheduleDrip();
  }, 70 + Math.random() * 380);
}

function stopRain() {
  if (!rainNodes) return;
  const nodes = rainNodes;
  rainNodes = null;
  clearTimeout(dripTimer);
  rainBus.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
  setTimeout(() => {
    try {
      nodes.hiss.stop();
      nodes.rumble.stop();
      nodes.lfo.stop();
    } catch {
      // すでに止まっている
    }
  }, 1500);
}

// ---- 効果音 ----

function ready() {
  return ctx && state.seOn && !state.muted && ctx.state === 'running';
}

function tone(freq, start, dur, { type = 'sine', peak = 0.2, attack = 0.01 } = {}) {
  const t = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(seBus);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

function swish(from, to, dur, peak = 0.25) {
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(dur + 0.1);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(from, t);
  bp.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp).connect(g).connect(seBus);
  src.start(t);
  src.stop(t + dur + 0.05);
}

function drop(freq = 900, start = 0, peak = 0.22) {
  const t = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq * 1.6, t);
  osc.frequency.exponentialRampToValueAtTime(freq, t + 0.06);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
  osc.connect(g).connect(seBus);
  osc.start(t);
  osc.stop(t + 0.22);
}

export const se = {
  // カードを配る
  deal() {
    if (!ready()) return;
    for (let i = 0; i < 5; i++) {
      setTimeout(() => ready() && swish(900, 2600, 0.12, 0.12), i * 90);
    }
  },
  // カードを手放す・消す
  discard() {
    if (!ready()) return;
    swish(2800, 500, 0.28, 0.2);
  },
  // スマホを渡す・受け取る
  handoff() {
    if (!ready()) return;
    tone(659.3, 0, 0.9, { peak: 0.12 });
    tone(987.8, 0.16, 1.1, { peak: 0.1 });
  },
  // 選ぶ・雨粒を置く
  tap() {
    if (!ready()) return;
    drop(1100, 0, 0.12);
  },
  // くじの雨粒
  tick() {
    if (!ready()) return;
    drop(700 + Math.random() * 500, 0, 0.16);
  },
  // 決定
  decide() {
    if (!ready()) return;
    [523.3, 659.3, 784.0, 1046.5].forEach((f, i) => {
      tone(f, i * 0.11, 1.6, { type: 'triangle', peak: 0.13 });
    });
  },
  // 記録完了（雨上がり）
  complete() {
    if (!ready()) return;
    [587.3, 740.0, 880.0, 1174.7, 1480.0].forEach((f, i) => {
      tone(f, i * 0.09, 1.8, { type: 'sine', peak: 0.11 });
    });
    for (let i = 0; i < 6; i++) drop(1500 + i * 180, 0.5 + i * 0.07, 0.05);
  },
};
