// 画面の表示と操作
import { loadCards } from './csv.js';
import * as G from './game.js';
import * as S from './storage.js';
import * as Sound from './sound.js';

const app = document.getElementById('app');
const muteButton = document.getElementById('mute');

let allCards = [];
let cardWarnings = [];
let cardError = null;
let game = null; // 進行中のゲーム
let view = { name: 'home' };
let ui = {}; // 画面ごとの一時的な状態（選択中のカードなど）

// ---------- 小道具 ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const DROP_SVG =
  '<svg viewBox="0 0 20 28" aria-hidden="true"><path d="M10 1C10 1 2 12 2 18a8 8 0 0 0 16 0C18 12 10 1 10 1Z"/></svg>';

function drops(n, max = 5, cls = '') {
  let out = '';
  for (let i = 1; i <= max; i++) out += `<span class="drop ${i <= n ? 'on' : ''} ${cls}">${DROP_SVG}</span>`;
  return out;
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${y}年${m}月${d}日`;
}

function playerName(i) {
  return game?.players[i] || (i === 0 ? 'ひとりめ' : 'ふたりめ');
}

function chip(text) {
  return text ? `<span class="chip">${esc(text)}</span>` : '';
}

function cardMeta(c) {
  return [c.category, c.duration, c.prep === 'なし' ? '準備なし' : c.prep, c.noise === '静か' ? '静か' : c.noise]
    .filter(Boolean)
    .map(chip)
    .join('');
}

function cardHtml(c, { cls = '', inner = '', attrs = '' } = {}) {
  return `<article class="card ${cls}" data-id="${esc(c.id)}" ${attrs}>
    <p class="card-text">${esc(c.text)}</p>
    ${c.detail ? `<p class="card-detail">${esc(c.detail)}</p>` : ''}
    ${c.items ? `<p class="card-items">使うもの：${esc(c.items)}</p>` : ''}
    <div class="chips">${cardMeta(c)}</div>
    ${inner}
  </article>`;
}

function header(title, { back = null, step = '' } = {}) {
  return `<header class="bar">
    ${back ? `<button class="link back" data-act="${back}">${back === 'quit' ? '中断' : '戻る'}</button>` : '<span></span>'}
    <div class="bar-title">${step ? `<span class="step">${esc(step)}</span>` : ''}${esc(title)}</div>
    <span></span>
  </header>`;
}

function render(html) {
  app.innerHTML = html;
  app.scrollTop = 0;
  window.scrollTo(0, 0);
}

function go(name, params = {}) {
  if (history.state?.ame !== 'app') history.pushState({ ame: 'app' }, '');
  view = { name, ...params };
  ui = {};
  draw();
}

function saveProgress() {
  if (game) S.saveGame(game);
}

// 確認ダイアログ（画面内）
function confirmBox(message, okLabel = 'はい', cancelLabel = 'やめる') {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true">
      <p>${message}</p>
      <div class="row">
        <button class="btn ghost" data-r="0">${esc(cancelLabel)}</button>
        <button class="btn" data-r="1">${esc(okLabel)}</button>
      </div></div>`;
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (!b && e.target !== wrap) return;
      wrap.remove();
      resolve(b ? b.dataset.r === '1' : false);
    });
    document.body.appendChild(wrap);
  });
}

function toast(message) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = message;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('out'), 2200);
  setTimeout(() => t.remove(), 2800);
}

// 長押しボタン
function bindHold(el, onDone, ms = 700) {
  let timer = null;
  const start = (e) => {
    e.preventDefault();
    Sound.unlock();
    el.classList.add('holding');
    timer = setTimeout(() => {
      el.classList.remove('holding');
      timer = null;
      onDone();
    }, ms);
  };
  const cancel = () => {
    el.classList.remove('holding');
    if (timer) clearTimeout(timer);
    timer = null;
  };
  el.addEventListener('pointerdown', start);
  el.addEventListener('pointerup', cancel);
  el.addEventListener('pointerleave', cancel);
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---------- 画面 ----------

const screens = {};

// ホーム
screens.home = async () => {
  const saved = S.loadGame();
  const records = await S.listRecords().catch(() => []);
  const pending = records.filter((r) => r.status === 'pending');
  const doneCount = records.filter((r) => r.status === 'done').length;

  render(`
    <section class="home">
      <div class="title-block">
        <h1 class="title">雨の日、<br>ふたりで<br>次は、</h1>
        <p class="lead">家の中でできることを、ふたりで一つ決めましょう。</p>
      </div>
      ${cardError ? `<p class="notice error">${esc(cardError)}</p>` : ''}
      <div class="stack">
        ${saved ? '<button class="btn" data-act="resume">続きから遊ぶ</button>' : ''}
        <button class="btn ${saved ? 'ghost' : ''}" data-act="setup" ${cardError ? 'disabled' : ''}>はじめる</button>
      </div>
      ${
        pending.length
          ? `<div class="section">
        <h2 class="h2">やりかけ</h2>
        <ul class="pending-list">
          ${pending
            .map(
              (r) => `<li><button class="pending" data-act="doing" data-id="${esc(r.id)}">
                <span class="pending-text">${esc(r.card.text)}</span>
                <span class="pending-date">${formatDate(r.decidedAt)}に決定</span>
              </button></li>`,
            )
            .join('')}
        </ul></div>`
          : ''
      }
      <nav class="home-nav">
        <button class="link" data-act="memories">思い出${doneCount ? `（${doneCount}）` : ''}</button>
        <button class="link" data-act="settings">設定</button>
        <button class="link" data-act="howto">遊び方</button>
      </nav>
    </section>`);

  on('resume', () => {
    game = saved;
    go('game');
  });
  on('setup', () => go('setup'));
  on('doing', (el) => go('doing', { id: el.dataset.id }));
  on('memories', () => go('memories'));
  on('settings', () => go('settings'));
  on('howto', () => go('howto'));
};

// 遊び方
screens.howto = () => {
  render(`${header('遊び方', { back: 'home' })}
    <section class="prose">
      <h2 class="h2">1. 配る</h2>
      <p>山札から、ひとり5枚ずつ「やりたいこと」のカードが配られます。</p>
      <h2 class="h2">2. 3枚まで減らす</h2>
      <p>自分の手札から、やりたくないカードを2枚手放します。「相手に見せない」で遊ぶときは、スマホを渡し合いながら進めます。</p>
      <h2 class="h2">3. 6枚から交互に消す</h2>
      <p>ふたりの3枚を合わせた6枚を一緒に見て、交互に1枚ずつ消していきます。先に消す人はランダムです。2枚残ったら次へ進みます。</p>
      <h2 class="h2">4. 雨粒を配る</h2>
      <p>それぞれが3つの雨粒を、残った2枚に好きなように分けます。合計の多いカードに決まります。同じ数なら雨粒くじで決めます。</p>
      <h2 class="h2">5. やってみて、記録する</h2>
      <p>決まったことを実際にやったら、日付と一言、写真を残して完了です。</p>
      <p class="muted">「雨粒くじ」の決め方を選ぶと、4番の代わりに6枚の中からくじで1枚が選ばれます。</p>
    </section>`);
  on('home', () => go('home'));
};

// 準備
screens.setup = () => {
  const names = S.getPref('names', ['', '']);
  const opts = S.getPref('setup', { mode: 'hidden', method: 'standard', noise: 'any', time: 'any' });
  ui.opts = { ...opts };

  const radio = (name, value, label, note = '') =>
    `<label class="choice"><input type="radio" name="${name}" value="${value}" ${ui.opts[name] === value ? 'checked' : ''}>
      <span><b>${esc(label)}</b>${note ? `<small>${esc(note)}</small>` : ''}</span></label>`;

  render(`${header('準備', { back: 'home' })}
    <form class="form" id="setup" autocomplete="off">
      <fieldset>
        <legend>ふたりの名前</legend>
        <div class="names">
          <input class="input p0" name="n0" maxlength="12" placeholder="ひとりめ" value="${esc(names[0])}">
          <input class="input p1" name="n1" maxlength="12" placeholder="ふたりめ" value="${esc(names[1])}">
        </div>
      </fieldset>
      <fieldset>
        <legend>手札の見せ方</legend>
        ${radio('mode', 'hidden', '相手に見せない', 'スマホを渡し合いながら遊びます')}
        ${radio('mode', 'open', '一緒に見る', '並んでひとつの画面を見ながら遊びます')}
      </fieldset>
      <fieldset>
        <legend>決め方</legend>
        ${radio('method', 'standard', G.METHODS.standard.label, G.METHODS.standard.note)}
        ${radio('method', 'lottery', G.METHODS.lottery.label, G.METHODS.lottery.note)}
      </fieldset>
      <fieldset>
        <legend>音</legend>
        <div class="seg">
          ${Object.entries(G.FILTERS.noise)
            .map(([k, f]) => `<label><input type="radio" name="noise" value="${k}" ${ui.opts.noise === k ? 'checked' : ''}><span>${esc(f.label)}</span></label>`)
            .join('')}
        </div>
      </fieldset>
      <fieldset>
        <legend>時間帯</legend>
        <div class="seg">
          ${Object.entries(G.FILTERS.time)
            .map(([k, f]) => `<label><input type="radio" name="time" value="${k}" ${ui.opts.time === k ? 'checked' : ''}><span>${esc(f.label)}</span></label>`)
            .join('')}
        </div>
      </fieldset>
      <p class="deck-count" id="deck-count"></p>
      <button class="btn" type="submit" id="start">カードを配る</button>
    </form>`);

  const form = document.getElementById('setup');
  const countEl = document.getElementById('deck-count');
  const startBtn = document.getElementById('start');

  const update = () => {
    const fd = new FormData(form);
    ui.opts = { mode: fd.get('mode'), method: fd.get('method'), noise: fd.get('noise'), time: fd.get('time') };
    const n = G.filterDeck(allCards, ui.opts).length;
    const enough = n >= G.MIN_DECK;
    countEl.innerHTML = enough
      ? `山札 <b>${n}</b> 枚`
      : `山札 <b>${n}</b> 枚：${G.MIN_DECK}枚以上必要です。条件をゆるめてください。`;
    countEl.classList.toggle('error', !enough);
    startBtn.disabled = !enough;
  };
  form.addEventListener('change', update);
  update();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const players = [fd.get('n0').trim() || 'ひとりめ', fd.get('n1').trim() || 'ふたりめ'];
    S.setPref('names', [fd.get('n0').trim(), fd.get('n1').trim()]);
    S.setPref('setup', ui.opts);
    try {
      game = G.createGame(allCards, {
        players,
        mode: ui.opts.mode,
        method: ui.opts.method,
        filters: { noise: ui.opts.noise, time: ui.opts.time },
      });
    } catch (err) {
      toast(err.message);
      return;
    }
    saveProgress();
    Sound.se.deal();
    go('game');
  });
  on('home', () => go('home'));
};

// ゲーム中の画面は game.phase と内部の段階で切り替える
screens.game = () => {
  if (!game) return go('home');
  switch (game.phase) {
    case 'keep':
      return gateOr(game.turn, `keep-${game.turn}`, drawKeep);
    case 'remove':
      return sharedOr('remove', drawRemove);
    case 'points':
      return gateOr(game.turn, `points-${game.turn}`, drawPoints);
    case 'reveal':
      return sharedOr('reveal', drawReveal);
    case 'lottery':
      return sharedOr('lottery', drawLottery);
    case 'result':
      return drawResult();
    default:
      return go('home');
  }
};

// 「相手に見せない」ときは、渡す画面を挟む
function gateOr(player, key, next) {
  if (game.mode === 'open' || game.gate === key) return next();
  const color = `p${player}`;
  render(`<section class="gate ${color}">
      <p class="gate-step">${esc(stepLabel())}</p>
      <p class="gate-msg">スマホを<br><b class="name ${color}">${esc(playerName(player))}</b> さんに<br>渡してください</p>
      <p class="muted">画面を見ないように渡しましょう</p>
      <button class="hold ${color}" id="hold"><span>${esc(playerName(player))} です<br><small>長押しで受け取る</small></span></button>
      <button class="link quit" data-act="quit">中断</button>
    </section>`);
  bindHold(document.getElementById('hold'), () => {
    Sound.se.handoff();
    game.gate = key;
    saveProgress();
    draw();
  });
  on('quit', quitGame);
}

// 手札を見せない遊び方では、ふたりで見る場面の前にひと声かける
function sharedOr(key, next) {
  if (game.mode === 'open' || game.gate === key) return next();
  const text = {
    remove: 'ここからは、ふたりで一緒に画面を見ます',
    reveal: 'ふたりとも雨粒を配り終えました',
    lottery: game.method === 'lottery' && !game.totals ? 'ふたりの3枚がそろいました' : '同じ数になりました',
  }[key];
  render(`<section class="gate shared">
      <p class="gate-step">${esc(stepLabel())}</p>
      <p class="gate-msg">${esc(text)}</p>
      <p class="muted">スマホをふたりの間に置いてください</p>
      <button class="btn" data-act="ok">ふたりで見る</button>
      <button class="link quit" data-act="quit">中断</button>
    </section>`);
  on('ok', () => {
    Sound.se.handoff();
    game.gate = key;
    saveProgress();
    draw();
  });
  on('quit', quitGame);
}

function stepLabel() {
  switch (game.phase) {
    case 'keep':
      return game.method === 'lottery' ? '1 / 2　3枚まで減らす' : '1 / 3　3枚まで減らす';
    case 'remove':
      return '2 / 3　6枚から消す';
    case 'points':
    case 'reveal':
      return '3 / 3　雨粒を配る';
    case 'lottery':
      return game.totals ? '3 / 3　同じ数のとき' : '2 / 2　くじで決める';
    default:
      return '';
  }
}

async function quitGame() {
  const ok = await confirmBox('ゲームを中断してホームに戻りますか？<br><small>あとで続きから遊べます</small>', '中断する');
  if (ok) {
    saveProgress();
    go('home');
  }
}

// 第1段階：手札を3枚まで減らす
function drawKeep() {
  const p = game.turn;
  const hand = game.hands[p];
  const left = hand.length - G.KEEP_SIZE;
  const changed = hand.length !== game.dealt[p].length;

  render(`${header(`${playerName(p)} さんの手札`, { back: 'quit', step: stepLabel() })}
    <section class="play p${p}">
      <p class="instruction">${
        left > 0
          ? `やりたくないカードを、あと <b>${left}</b> 枚手放してください`
          : 'この3枚を残します。よければ決定してください'
      }</p>
      <div class="cards">
        ${hand
          .map((id) => {
            const c = game.cards[id];
            const selected = ui.selected === id;
            return cardHtml(c, {
              cls: `pick ${selected ? 'selected' : ''} ${left === 0 ? 'kept' : ''}`,
              attrs: left > 0 ? 'data-act="select" role="button" tabindex="0"' : '',
              inner: selected ? '<button class="btn small danger" data-act="discard">このカードを手放す</button>' : '',
            });
          })
          .join('')}
      </div>
      ${
        left === 0
          ? `<div class="row sticky">
          <button class="btn ghost" data-act="redo">やり直す</button>
          <button class="btn" data-act="confirm">この3枚にする</button></div>`
          : changed
            ? '<div class="row"><button class="link" data-act="redo">やり直す</button></div>'
            : ''
      }
    </section>`);

  on('select', (el, e) => {
    if (e.target.closest('[data-act="discard"]')) return;
    ui.selected = ui.selected === el.dataset.id ? null : el.dataset.id;
    Sound.se.tap();
    drawKeep();
  });
  on('discard', (el) => {
    const card = el.closest('.card');
    card.classList.add('leaving');
    Sound.se.discard();
    setTimeout(() => {
      game = G.discard(game, p, ui.selected);
      ui.selected = null;
      saveProgress();
      drawKeep();
    }, 380);
  });
  on('redo', () => {
    game = G.resetHand(game, p);
    ui.selected = null;
    saveProgress();
    drawKeep();
  });
  on('confirm', () => {
    game = G.confirmKeep(game, p);
    game.gate = null;
    saveProgress();
    if (game.phase === 'keep') Sound.se.handoff();
    go('game');
  });
  on('quit', quitGame);
}

// 第2段階：6枚から交互に消す
function drawRemove() {
  const p = game.turn;
  const removedCount = game.removed.length;
  const total = 6 - G.FINAL_SIZE;

  render(`${header('6枚から交互に消す', { back: 'quit', step: stepLabel() })}
    <section class="play p${p}">
      ${removedCount === 0 ? `<p class="first">ランダムで、先に消すのは <b class="name p${game.firstRemover}">${esc(playerName(game.firstRemover))}</b> さん</p>` : ''}
      <p class="instruction"><b class="name p${p}">${esc(playerName(p))}</b> さんが1枚消してください
        <span class="count">（${removedCount + 1} / ${total}）</span></p>
      <div class="cards">
        ${game.pool
          .map((id) =>
            cardHtml(game.cards[id], {
              cls: `pick compact ${ui.selected === id ? 'selected' : ''}`,
              attrs: 'data-act="select" role="button" tabindex="0"',
              inner: ui.selected === id ? '<button class="btn small danger" data-act="remove">このカードを消す</button>' : '',
            }),
          )
          .join('')}
      </div>
    </section>`);

  on('select', (el, e) => {
    if (e.target.closest('[data-act="remove"]')) return;
    ui.selected = ui.selected === el.dataset.id ? null : el.dataset.id;
    Sound.se.tap();
    drawRemove();
  });
  on('remove', (el) => {
    el.closest('.card').classList.add('leaving');
    Sound.se.discard();
    setTimeout(() => {
      game = G.removeFromPool(game, ui.selected);
      ui.selected = null;
      if (game.phase !== 'remove') game.gate = null;
      saveProgress();
      go('game');
    }, 380);
  });
  on('quit', quitGame);
}

// 第3段階：雨粒を3つ配る
function drawPoints() {
  const p = game.turn;
  if (!ui.alloc) ui.alloc = Object.fromEntries(game.pool.map((id) => [id, 0]));
  const used = Object.values(ui.alloc).reduce((a, b) => a + b, 0);
  const rest = G.POINTS - used;

  render(`${header(`${playerName(p)} さんの雨粒`, { back: 'quit', step: stepLabel() })}
    <section class="play p${p}">
      <p class="instruction">3つの雨粒を、2枚に分けてください<br>
        <small>${game.mode === 'hidden' ? '相手には合計だけが見えます' : 'やりたい方に多く置きましょう'}</small></p>
      <p class="rest">残りの雨粒 ${drops(rest, G.POINTS, 'big')}</p>
      <div class="cards">
        ${game.pool
          .map((id) => {
            const n = ui.alloc[id];
            let buttons = '';
            for (let i = 1; i <= G.POINTS; i++) {
              buttons += `<button class="drop-btn ${i <= n ? 'on' : ''}" data-act="drop" data-card="${esc(id)}" data-n="${i}" aria-label="雨粒${i}つ">${DROP_SVG}</button>`;
            }
            return cardHtml(game.cards[id], { cls: 'compact', inner: `<div class="drop-row">${buttons}</div>` });
          })
          .join('')}
      </div>
      <div class="row sticky">
        <button class="btn" data-act="ok" ${rest === 0 ? '' : 'disabled'}>これで決める</button>
      </div>
    </section>`);

  on('drop', (el) => {
    const id = el.dataset.card;
    const n = Number(el.dataset.n);
    const other = game.pool.find((x) => x !== id);
    const next = ui.alloc[id] === n ? n - 1 : n;
    ui.alloc[id] = next;
    ui.alloc[other] = G.POINTS - next;
    Sound.se.tap();
    drawPoints();
  });
  on('ok', () => {
    game = G.setPoints(game, p, ui.alloc);
    game.gate = null;
    saveProgress();
    if (game.phase === 'points') Sound.se.handoff();
    go('game');
  });
  on('quit', quitGame);
}

// 公開：合計だけを見せる
function drawReveal() {
  const tie = G.isTie(game);
  render(`${header('雨粒の合計', { back: 'quit', step: stepLabel() })}
    <section class="play">
      <p class="instruction">${ui.shown ? (tie ? '同じ数になりました。雨粒くじで決めます' : 'ふたりの雨粒が集まりました') : 'せーので公開しましょう'}</p>
      <div class="cards">
        ${game.pool
          .map((id) =>
            cardHtml(game.cards[id], {
              cls: 'compact',
              inner: `<div class="total ${ui.shown ? 'shown' : ''}">${
                ui.shown ? `<span class="total-drops">${drops(game.totals[id], G.POINTS * 2, 'fall')}</span><b>${game.totals[id]}</b>` : '<span class="hidden-total">？</span>'
              }</div>`,
            }),
          )
          .join('')}
      </div>
      <div class="row sticky">
        ${
          ui.shown
            ? `<button class="btn" data-act="next">${tie ? '雨粒くじへ' : '結果を見る'}</button>`
            : '<button class="btn" data-act="show">公開する</button>'
        }
      </div>
    </section>`);

  on('show', () => {
    ui.shown = true;
    Sound.se.tap();
    setTimeout(() => Sound.se.tap(), 140);
    setTimeout(() => Sound.se.tap(), 280);
    drawReveal();
  });
  on('next', () => {
    game = G.resolveReveal(game);
    game.gate = game.phase === 'lottery' ? 'lottery' : null;
    saveProgress();
    go('game');
  });
  on('quit', quitGame);
}

// 雨粒くじ
function drawLottery() {
  const ids = game.lotteryFrom;
  render(`${header('雨粒くじ', { back: ui.running ? null : 'quit', step: stepLabel() })}
    <section class="play lottery">
      <p class="instruction">${ui.done ? '雨粒が止まりました' : ui.running ? '雨粒が落ちています…' : '雨粒が1枚を選びます'}</p>
      <div class="cards">
        ${ids.map((id) => cardHtml(game.cards[id], { cls: 'compact lot', inner: `<span class="lot-drop">${DROP_SVG}</span>` })).join('')}
      </div>
      <div class="row sticky">
        ${
          ui.done
            ? '<button class="btn" data-act="next">結果を見る</button>'
            : `<button class="btn" data-act="spin" ${ui.running ? 'disabled' : ''}>くじを引く</button>`
        }
      </div>
    </section>`);

  on('spin', () => {
    ui.running = true;
    drawLottery();
    const els = [...app.querySelectorAll('.card.lot')];
    const target = ids.indexOf(game.decidedId);
    const steps = ids.length * 4 + ((target - 0 + ids.length) % ids.length) + 1;
    let i = 0;
    const tick = () => {
      const cur = i % ids.length;
      els.forEach((el, k) => el.classList.toggle('lit', k === cur));
      Sound.se.tick();
      i++;
      if (i < steps) {
        const progress = i / steps;
        setTimeout(tick, 70 + progress * progress * 420);
      } else {
        setTimeout(() => {
          ui.running = false;
          ui.done = true;
          drawLottery();
          app.querySelectorAll('.card.lot').forEach((el, k) => el.classList.toggle('lit', k === target));
          Sound.se.decide();
        }, 500);
      }
    };
    tick();
  });
  on('next', () => {
    game = G.finishLottery(game);
    saveProgress();
    go('game');
  });
  on('quit', quitGame);
}

// 結果
function drawResult() {
  const c = game.cards[game.decidedId];
  render(`<section class="result">
      <p class="result-label">ふたりの次は、</p>
      ${cardHtml(c, { cls: 'big decided' })}
      <p class="result-label end">に決まりました</p>
      <div class="stack">
        <button class="btn" data-act="now">今からやる</button>
        <button class="btn ghost" data-act="later">あとでやる</button>
      </div>
    </section>`);
  if (!ui.played) {
    ui.played = true;
    Sound.se.decide();
  }

  const save = async () => {
    const record = await S.saveRecord({
      id: S.newId(),
      cardId: c.id,
      card: { ...c },
      players: [...game.players],
      method: game.method,
      decidedAt: new Date().toISOString(),
      status: 'pending',
      doneDate: null,
      memo: '',
      rating: 0,
      photo: null,
    });
    game = null;
    S.clearGame();
    return record;
  };
  on('now', async () => {
    const r = await save();
    go('doing', { id: r.id });
  });
  on('later', async () => {
    await save();
    toast('「やりかけ」に入れました');
    go('home');
  });
}

// 実行中
screens.doing = async () => {
  const r = await S.getRecord(view.id);
  if (!r) return go('home');
  render(`${header('やってみよう', { back: 'home' })}
    <section class="doing">
      ${cardHtml(r.card, { cls: 'big' })}
      <p class="muted center">${esc(r.players.join(' と '))}　${formatDate(r.decidedAt)}に決定</p>
      <div class="stack">
        <button class="btn" data-act="record">やった！記録する</button>
        <button class="link" data-act="skip">今回は見送る</button>
      </div>
    </section>`);
  on('home', () => go('home'));
  on('record', () => go('record', { id: r.id }));
  on('skip', async () => {
    if (!(await confirmBox('このカードを見送りますか？<br><small>「やりかけ」から外れます</small>', '見送る'))) return;
    await S.saveRecord({ ...r, status: 'skipped' });
    go('home');
  });
};

// 写真を縮小して JPEG にする
async function resizePhoto(file, max = 1280) {
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }
  const w = source.width;
  const h = source.height;
  const scale = Math.min(1, max / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff'; // 透明な部分は白にする
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
}

// 記録の入力（新規・編集）
screens.record = async () => {
  const r = await S.getRecord(view.id);
  if (!r) return go('home');
  const editing = r.status === 'done';
  if (ui.photo === undefined) ui.photo = r.photo ?? null;
  if (ui.rating === undefined) ui.rating = r.rating || 0;
  const photoUrl = ui.photo ? URL.createObjectURL(ui.photo) : '';

  render(`${header(editing ? '記録を直す' : '思い出を記録', { back: 'back' })}
    <form class="form" id="rec">
      <div class="card compact plain"><p class="card-text">${esc(r.card.text)}</p></div>
      <fieldset>
        <legend>やった日</legend>
        <input class="input" type="date" name="date" value="${esc(r.doneDate || today())}" required>
      </fieldset>
      <fieldset>
        <legend>どうだった？</legend>
        <div class="rating">${[1, 2, 3, 4, 5]
          .map((i) => `<button type="button" class="drop-btn ${i <= ui.rating ? 'on' : ''}" data-act="rate" data-n="${i}" aria-label="${i}">${DROP_SVG}</button>`)
          .join('')}</div>
      </fieldset>
      <fieldset>
        <legend>ひとこと</legend>
        <textarea class="input" name="memo" rows="3" maxlength="400" placeholder="ふたりの一言を残しましょう">${esc(r.memo)}</textarea>
      </fieldset>
      <fieldset>
        <legend>写真（1枚）</legend>
        ${
          ui.photo
            ? `<figure class="photo"><img src="${photoUrl}" alt=""><button type="button" class="link" data-act="unphoto">写真を外す</button></figure>`
            : '<label class="btn ghost file">写真を選ぶ<input type="file" accept="image/*" id="photo" hidden></label>'
        }
      </fieldset>
      <button class="btn" type="submit">${editing ? '保存する' : '記録して完了'}</button>
    </form>`);

  const form = document.getElementById('rec');
  const keep = () => {
    ui.memo = form.memo.value;
    ui.date = form.date.value;
  };
  if (ui.memo !== undefined) form.memo.value = ui.memo;
  if (ui.date !== undefined) form.date.value = ui.date;

  on('rate', (el) => {
    keep();
    const n = Number(el.dataset.n);
    ui.rating = ui.rating === n ? n - 1 : n;
    Sound.se.tap();
    screens.record();
  });
  on('unphoto', () => {
    keep();
    ui.photo = null;
    screens.record();
  });
  document.getElementById('photo')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    keep();
    try {
      ui.photo = await resizePhoto(file);
    } catch {
      toast('写真を読み込めませんでした');
    }
    screens.record();
  });
  on('back', () => (editing ? go('memory', { id: r.id }) : go('doing', { id: r.id })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await S.saveRecord({
      ...r,
      status: 'done',
      doneDate: form.date.value || today(),
      memo: form.memo.value.trim(),
      rating: ui.rating,
      photo: ui.photo,
    });
    if (editing) {
      toast('保存しました');
      go('memory', { id: r.id });
    } else {
      go('complete', { id: r.id });
    }
  });
};

// 記録完了（雨上がり）
screens.complete = async () => {
  const r = await S.getRecord(view.id);
  document.body.classList.add('clear-sky');
  render(`<section class="complete">
      <div class="sun" aria-hidden="true"></div>
      <p class="complete-title">雨上がり</p>
      <p class="complete-text">「${esc(r?.card.text ?? '')}」<br>${formatDate(r?.doneDate)}の思い出になりました。</p>
      <div class="stack">
        <button class="btn" data-act="memories">思い出を見る</button>
        <button class="btn ghost" data-act="home">ホームへ</button>
      </div>
    </section>`);
  Sound.se.complete();
  on('memories', () => go('memories'));
  on('home', () => go('home'));
};

// 思い出一覧
screens.memories = async () => {
  const records = (await S.listRecords()).filter((r) => r.status === 'done');
  records.sort((a, b) => String(b.doneDate).localeCompare(String(a.doneDate)) || String(b.decidedAt).localeCompare(String(a.decidedAt)));
  const urls = [];
  render(`${header('思い出', { back: 'home' })}
    <section class="memories">
      ${
        records.length
          ? `<p class="muted center">これまでに ${records.length} 回</p>
        <ol class="timeline">
          ${records
            .map((r) => {
              let thumb = '';
              if (r.photo) {
                const u = URL.createObjectURL(r.photo);
                urls.push(u);
                thumb = `<img class="thumb" src="${u}" alt="">`;
              }
              return `<li><button class="memory" data-act="open" data-id="${esc(r.id)}">
                <span class="memory-date">${formatDate(r.doneDate)}</span>
                <span class="memory-body">
                  <span class="memory-text">${esc(r.card.text)}</span>
                  ${r.rating ? `<span class="memory-rating">${drops(r.rating, 5, 'small')}</span>` : ''}
                  ${r.memo ? `<span class="memory-memo">${esc(r.memo)}</span>` : ''}
                </span>
                ${thumb}
              </button></li>`;
            })
            .join('')}
        </ol>`
          : '<p class="empty">まだ思い出はありません。<br>雨の日に、ふたりで何かしてみましょう。</p>'
      }
    </section>`);
  on('home', () => go('home'));
  on('open', (el) => go('memory', { id: el.dataset.id }));
};

// 思い出の詳細
screens.memory = async () => {
  const r = await S.getRecord(view.id);
  if (!r) return go('memories');
  const photo = r.photo ? URL.createObjectURL(r.photo) : '';
  render(`${header(formatDate(r.doneDate), { back: 'memories' })}
    <section class="memory-detail">
      ${photo ? `<img class="photo-full" src="${photo}" alt="">` : ''}
      ${cardHtml(r.card, { cls: 'big' })}
      ${r.rating ? `<p class="center">${drops(r.rating, 5)}</p>` : ''}
      ${r.memo ? `<p class="memo">${esc(r.memo)}</p>` : ''}
      <p class="muted center">${esc(r.players.join(' と '))}</p>
      <div class="row">
        <button class="btn ghost" data-act="del">削除</button>
        <button class="btn" data-act="edit">直す</button>
      </div>
    </section>`);
  on('memories', () => go('memories'));
  on('edit', () => go('record', { id: r.id }));
  on('del', async () => {
    if (!(await confirmBox('この思い出を削除しますか？<br><small>元には戻せません</small>', '削除する'))) return;
    await S.deleteRecord(r.id);
    go('memories');
  });
};

// 設定
screens.settings = () => {
  const snd = Sound.getState();
  const enabled = allCards.filter((c) => c.enabled).length;
  render(`${header('設定', { back: 'home' })}
    <section class="form">
      <fieldset>
        <legend>音</legend>
        <label class="toggle"><input type="checkbox" id="rain" ${snd.rainOn ? 'checked' : ''}><span>雨音</span></label>
        <label class="toggle"><input type="checkbox" id="se" ${snd.seOn ? 'checked' : ''}><span>効果音</span></label>
        <p class="muted">画面右上のボタンで、すべての音をまとめて消せます。</p>
      </fieldset>
      <fieldset>
        <legend>思い出の書き出し</legend>
        <p class="muted">写真も含めて1つのファイルに保存します。機種変更の前や、ときどきの控えにどうぞ。</p>
        <div class="row">
          <button class="btn ghost" data-act="export">書き出す</button>
          <label class="btn ghost file">読み込む<input type="file" accept="application/json,.json" id="import" hidden></label>
        </div>
      </fieldset>
      <fieldset>
        <legend>カード</legend>
        <p class="muted">山札に入るカード：${enabled} 枚（全 ${allCards.length} 枚）</p>
        ${cardWarnings.map((w) => `<p class="notice">${esc(w)}</p>`).join('')}
      </fieldset>
    </section>`);

  document.getElementById('rain').addEventListener('change', (e) => {
    S.setPref('rainOn', e.target.checked);
    Sound.configure({ rainOn: e.target.checked });
  });
  document.getElementById('se').addEventListener('change', (e) => {
    S.setPref('seOn', e.target.checked);
    Sound.configure({ seOn: e.target.checked });
  });
  on('export', async () => {
    const data = await S.exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ame-futari-${today()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast(`${data.records.length} 件を書き出しました`);
  });
  document.getElementById('import').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const { added, updated } = await S.importAll(data);
      toast(`追加 ${added} 件、更新 ${updated} 件`);
    } catch (err) {
      toast(err.message || '読み込めませんでした');
    }
    e.target.value = '';
  });
  on('home', () => go('home'));
};

// ---------- 共通 ----------

// data-act の付いた要素にクリックを結びつける
function on(act, handler) {
  app.querySelectorAll(`[data-act="${act}"]`).forEach((el) => {
    el.addEventListener('click', (e) => {
      if (el.disabled) return;
      handler(el, e);
    });
  });
}

function draw() {
  if (view.name !== 'complete') document.body.classList.remove('clear-sky');
  const fn = screens[view.name] ?? screens.home;
  Promise.resolve(fn()).catch((err) => {
    console.error(err);
    toast('うまく表示できませんでした');
  });
}

// Android の「戻る」操作：ゲーム中は確認、ほかの画面はホームへ
function setupBack() {
  history.replaceState({ ame: 'base' }, '');
  history.pushState({ ame: 'app' }, '');
  window.addEventListener('popstate', () => {
    if (view.name === 'home') return; // ホームでは普通に戻る（アプリを閉じる）
    history.pushState({ ame: 'app' }, '');
    if (view.name === 'game') quitGame();
    else if (view.name === 'memory') go('memories');
    else go('home');
  });
}

// 音の初期化とミュートボタン
function setupSound() {
  Sound.configure({
    muted: S.getPref('muted', false),
    rainOn: S.getPref('rainOn', true),
    seOn: S.getPref('seOn', true),
  });
  const paint = () => {
    const muted = Sound.getState().muted;
    muteButton.classList.toggle('muted', muted);
    muteButton.setAttribute('aria-label', muted ? '音を出す' : '音を消す');
  };
  paint();
  muteButton.addEventListener('click', () => {
    Sound.unlock();
    const muted = !Sound.getState().muted;
    S.setPref('muted', muted);
    Sound.configure({ muted });
    paint();
  });
  const first = () => {
    Sound.unlock();
    window.removeEventListener('pointerdown', first, true);
  };
  window.addEventListener('pointerdown', first, true);
}

// 背景の雨
function setupRain() {
  const layer = document.getElementById('rain');
  const count = 46;
  let html = '';
  for (let i = 0; i < count; i++) {
    const left = Math.random() * 100;
    const delay = -Math.random() * 3;
    const dur = 0.9 + Math.random() * 1.1;
    const len = 30 + Math.random() * 60;
    const op = 0.12 + Math.random() * 0.25;
    html += `<i style="left:${left}%;animation-delay:${delay}s;animation-duration:${dur}s;height:${len}px;opacity:${op}"></i>`;
  }
  layer.innerHTML = html;
}

async function start() {
  setupRain();
  setupSound();
  setupBack();
  try {
    const { cards, warnings } = await loadCards();
    allCards = cards;
    cardWarnings = warnings;
  } catch (err) {
    cardError = err.message;
  }
  draw();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
