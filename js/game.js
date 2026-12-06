// ゲームの規則だけを扱う部分（画面表示とは切り離してある）
// 将来アプリ化するときも、このファイルはほぼそのまま使える

export const HAND_SIZE = 5;
export const KEEP_SIZE = 3;
export const FINAL_SIZE = 2;
export const POINTS = 3;
export const MIN_DECK = HAND_SIZE * 2;

export const METHODS = {
  standard: {
    label: 'ふたりで決める',
    note: '3枚ずつ残す → 6枚から交互に消す → 残った2枚に雨粒を3つずつ配る',
  },
  lottery: {
    label: '雨粒くじ',
    note: '3枚ずつ残す → 6枚の中から雨粒くじで1枚を選ぶ',
  },
};

export const FILTERS = {
  noise: {
    any: { label: 'どちらでも', test: () => true },
    quiet: { label: '静かなものだけ', test: (c) => c.noise !== '少し音が出る' },
  },
  time: {
    any: { label: 'いつでも', test: () => true },
    day: { label: '昼', test: (c) => c.timeOfDay !== '夜向き' },
    night: { label: '夜', test: (c) => c.timeOfDay !== '昼向き' },
  },
};

// 暗号用の乱数で 0 以上 n 未満の整数を返す
export function randomInt(n) {
  if (globalThis.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / n) * n;
    do {
      globalThis.crypto.getRandomValues(buf);
    } while (buf[0] >= limit);
    return buf[0] % n;
  }
  return Math.floor(Math.random() * n);
}

export function shuffle(list, rand = randomInt) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function filterDeck(cards, filters = {}) {
  const noise = FILTERS.noise[filters.noise] ?? FILTERS.noise.any;
  const time = FILTERS.time[filters.time] ?? FILTERS.time.any;
  return cards.filter((c) => c.enabled && noise.test(c) && time.test(c));
}

// 新しいゲームを作る
export function createGame(cards, { players, mode, method, filters }, rand = randomInt) {
  const deck = filterDeck(cards, filters);
  if (deck.length < MIN_DECK) {
    throw new Error(`山札が${MIN_DECK}枚に足りません（${deck.length}枚）`);
  }
  const dealt = shuffle(deck, rand).slice(0, HAND_SIZE * 2);
  const cardMap = Object.fromEntries(dealt.map((c) => [c.id, c]));
  return {
    v: 1,
    startedAt: new Date().toISOString(),
    players: [...players],
    mode, // 'hidden'（相手に見せない）| 'open'（一緒に見る）
    method, // 'standard' | 'lottery'
    cards: cardMap, // 配ったカードの写し（CSV が差し替わっても再開できるように）
    dealt: [dealt.slice(0, HAND_SIZE).map((c) => c.id), dealt.slice(HAND_SIZE).map((c) => c.id)],
    hands: [dealt.slice(0, HAND_SIZE).map((c) => c.id), dealt.slice(HAND_SIZE).map((c) => c.id)],
    phase: 'keep', // keep → remove → points → reveal → lottery → result
    turn: 0,
    pool: [],
    firstRemover: null,
    removed: [],
    points: [null, null],
    totals: null,
    lotteryFrom: null,
    decidedId: null,
  };
}

// 第1段階：手札から1枚手放す
export function discard(state, player, cardId) {
  const hand = state.hands[player];
  if (!hand.includes(cardId) || hand.length <= KEEP_SIZE) return state;
  const hands = state.hands.map((h, i) => (i === player ? h.filter((id) => id !== cardId) : h));
  return { ...state, hands };
}

// 第1段階：手放したカードを手札に戻す
export function resetHand(state, player) {
  const hands = state.hands.map((h, i) => (i === player ? [...state.dealt[player]] : h));
  return { ...state, hands };
}

// 第1段階：手札を決めて次へ
export function confirmKeep(state, player, rand = randomInt) {
  if (state.hands[player].length !== KEEP_SIZE) return state;
  if (player === 0) return { ...state, turn: 1 };
  const pool = shuffle([...state.hands[0], ...state.hands[1]], rand);
  if (state.method === 'lottery') {
    return startLottery({ ...state, pool }, pool, rand);
  }
  const first = rand(2);
  return { ...state, pool, phase: 'remove', firstRemover: first, turn: first };
}

// 第2段階：6枚から交互に1枚ずつ消す
export function removeFromPool(state, cardId) {
  if (state.phase !== 'remove' || !state.pool.includes(cardId)) return state;
  const pool = state.pool.filter((id) => id !== cardId);
  const removed = [...state.removed, { id: cardId, by: state.turn }];
  if (pool.length <= FINAL_SIZE) {
    return { ...state, pool, removed, phase: 'points', turn: 0 };
  }
  return { ...state, pool, removed, turn: 1 - state.turn };
}

// 第3段階：雨粒（3点）を2枚に配る。alloc は { cardId: 点数 }
export function setPoints(state, player, alloc) {
  const sum = state.pool.reduce((s, id) => s + (alloc[id] ?? 0), 0);
  if (sum !== POINTS) return state;
  const points = state.points.map((p, i) => (i === player ? { ...alloc } : p));
  if (player === 0) return { ...state, points, turn: 1 };
  const totals = Object.fromEntries(
    state.pool.map((id) => [id, (points[0][id] ?? 0) + (points[1][id] ?? 0)]),
  );
  return { ...state, points, totals, phase: 'reveal' };
}

// 公開後：最高点のカードに決める。同点なら雨粒くじへ
export function resolveReveal(state, rand = randomInt) {
  const max = Math.max(...Object.values(state.totals));
  const top = state.pool.filter((id) => state.totals[id] === max);
  if (top.length === 1) return { ...state, phase: 'result', decidedId: top[0] };
  return startLottery(state, top, rand);
}

export function isTie(state) {
  if (!state.totals) return false;
  const values = Object.values(state.totals);
  return values.every((v) => v === values[0]);
}

function startLottery(state, candidates, rand) {
  const decidedId = candidates[rand(candidates.length)];
  return { ...state, phase: 'lottery', lotteryFrom: [...candidates], decidedId };
}

export function finishLottery(state) {
  return { ...state, phase: 'result' };
}
