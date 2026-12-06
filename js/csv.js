// cards.csv を読み込んで、カードの配列に変換する

export const COLUMNS = [
  'id', 'text', 'detail', 'category', 'duration', 'prep', 'items',
  'energy', 'noise', 'mess', 'timeOfDay', 'tags', 'enabled',
];

// RFC 4180 形式（ダブルクォート、改行を含むセル）に対応した CSV パーサー
export function parseCsv(source) {
  const text = source.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function toBool(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === '') return true; // 空欄は「山札に入れる」扱い
  return !['false', '0', 'いいえ', 'no', 'off'].includes(v);
}

function splitList(value, separator) {
  return String(value ?? '')
    .split(separator)
    .map((s) => s.trim())
    .filter(Boolean);
}

// CSV の文字列からカードを作る。id か本文が空の行は読み飛ばす
export function cardsFromCsv(source) {
  const rows = parseCsv(source);
  if (rows.length === 0) return { cards: [], warnings: ['CSV が空です'] };

  const header = rows[0].map((h) => h.trim());
  const index = Object.fromEntries(header.map((h, i) => [h, i]));
  const warnings = [];
  for (const col of ['id', 'text']) {
    if (!(col in index)) warnings.push(`列「${col}」が見つかりません`);
  }

  const seen = new Set();
  const cards = [];
  for (let r = 1; r < rows.length; r++) {
    const get = (col) => (col in index ? (rows[r][index[col]] ?? '').trim() : '');
    const id = get('id');
    const text = get('text');
    if (!id || !text) continue;
    if (seen.has(id)) {
      warnings.push(`id「${id}」が重複しています（${r + 1}行目は読み飛ばしました）`);
      continue;
    }
    seen.add(id);
    cards.push({
      id,
      text,
      detail: get('detail'),
      category: get('category'),
      duration: get('duration'),
      prep: get('prep'),
      items: get('items'),
      energy: get('energy'),
      noise: get('noise'),
      mess: get('mess'),
      timeOfDay: get('timeOfDay'),
      tags: splitList(get('tags'), '|'),
      enabled: toBool(get('enabled')),
    });
  }
  return { cards, warnings };
}

export async function loadCards(url = 'cards.csv') {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`cards.csv を読み込めませんでした（${res.status}）`);
  return cardsFromCsv(await res.text());
}
