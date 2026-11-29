import { describe, expect, it } from 'vitest';
import { ALL_TILES, BLANK, bonusAt, CENTER, RACK_SIZE, SIZE, SQUARES, TILES } from '../src/games/xepchu/board';
import { findMoves, leaveValue, xepChuBotAction } from '../src/games/xepchu/bot';
import { DAWG, ROOT, WORD_COUNT } from '../src/games/xepchu/dawg';
import {
  applyXepChu,
  canExchange,
  checkMove,
  createXepChu,
  XepChuError,
  type NewXepChuPlayer,
  type Placement,
  type Tile,
  type XepChuAction,
  type XepChuState,
} from '../src/games/xepchu/game';
import { isWord, unpackDictionary } from '../src/games/xepchu/words';
import WORD_LIST from '../scripts/words/enable1.txt?raw';

const dict = unpackDictionary(DAWG, ROOT);

const PEOPLE: NewXepChuPlayer[] = [
  { name: 'Đăng', token: 'nonLa', color: 'red' },
  { name: 'Lan', token: 'conTrau', color: 'indigo' },
  { name: 'Minh', token: 'quaCam', color: 'green' },
  { name: 'Hoa', token: 'xeDap', color: 'purple' },
];

const sq = (r: number, c: number) => r * SIZE + c;
/** Tiles for a word laid across from (r, c) (or down), one placement per letter; lowercase = a blank. */
function lay(word: string, r: number, c: number, down = false): Placement[] {
  return [...word].map((ch, k) => {
    const square = down ? sq(r + k, c) : sq(r, c + k);
    return ch === ch.toLowerCase() ? { square, tile: BLANK, letter: ch.toUpperCase() } : { square, tile: ch };
  });
}
/** A board with these words already on it. */
function boardWith(...words: [string, number, number, boolean?][]): (Tile | null)[] {
  const board: (Tile | null)[] = Array(SQUARES).fill(null);
  for (const [w, r, c, down] of words) for (const p of lay(w, r, c, down)) board[p.square] = { letter: p.letter ?? p.tile, blank: p.tile === BLANK };
  return board;
}
/** A game, Đăng to play, with these racks and this board. */
function game(board: (Tile | null)[], ...racks: string[]): XepChuState {
  const s = createXepChu({ players: PEOPLE.slice(0, racks.length), seed: 1 });
  return { ...s, board, players: s.players.map((p, i) => ({ ...p, rack: [...racks[i]] })), current: 0 };
}

describe('Xếp Chữ words', () => {
  it('holds every word of 2–13 letters from the list, and nothing else', () => {
    const words = WORD_LIST.split(/\r?\n/)
      .filter((w) => /^[a-z]{2,13}$/.test(w))
      .map((w) => w.toUpperCase());
    expect(words.length).toBe(WORD_COUNT);
    for (const w of words) if (!isWord(dict, w)) throw new Error(`missing: ${w}`);
    for (const w of ['CAT', 'QUIZ', 'ZOO', 'LOTUS', 'RICE']) expect(isWord(dict, w)).toBe(true);
    for (const w of ['XQZ', 'CATX', 'A', '', 'LOTUSES1', 'NGHE']) expect(isWord(dict, w)).toBe(false);
  });
});

describe('Xếp Chữ board and tiles', () => {
  it('is 13×13 with the lotus in the middle doubling the first word, and bonus squares symmetric', () => {
    expect(CENTER).toBe(sq(6, 6));
    expect(bonusAt(CENTER)).toBe('DW');
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) expect(bonusAt(sq(r, c))).toBe(bonusAt(sq(c, r)));
    expect(ALL_TILES).toHaveLength(81);
    expect(ALL_TILES.filter((t) => t === BLANK)).toHaveLength(2);
    expect(Object.values(TILES).reduce((sum, t) => sum + t.count, 0)).toBe(81);
  });
});

describe('Xếp Chữ moves', () => {
  const empty = () => Array<Tile | null>(SQUARES).fill(null);

  it('the first word must cover the lotus, be at least two letters, and be a word', () => {
    expect(checkMove(empty(), null, lay('CAT', 0, 0), dict)).toEqual({ error: 'center' });
    expect(checkMove(empty(), null, lay('A', 6, 6), dict)).toEqual({ error: 'tooShort' });
    expect(checkMove(empty(), null, lay('CXT', 6, 5), dict)).toEqual({ error: 'notWord', word: 'CXT' });
    const ok = checkMove(empty(), null, lay('CAT', 6, 5), dict);
    // C 3 + A 1 + T 1 = 5, doubled by the lotus.
    expect(ok).toMatchObject({ error: null, points: 10, words: [{ word: 'CAT' }] });
  });

  it('tiles in one line, no gaps, joined to what is there; every word made counts', () => {
    const board = boardWith(['CAT', 6, 5]);
    expect(checkMove(board, null, [lay('S', 6, 8)[0], lay('X', 7, 9)[0]], dict)).toEqual({ error: 'notInLine' });
    expect(checkMove(board, null, lay('DOG', 0, 0), dict)).toEqual({ error: 'notJoined' });
    expect(checkMove(board, null, [lay('A', 7, 5)[0], lay('E', 9, 5)[0]], dict)).toEqual({ error: 'gap' });
    expect(checkMove(board, null, lay('C', 6, 5), dict)).toEqual({ error: 'taken' });
    // CATS: S on a plain square (6, 8).
    expect(checkMove(board, null, lay('S', 6, 8), dict)).toMatchObject({ error: null, points: 6, words: [{ word: 'CATS' }] });
    // AT down from the A of CAT: plays T below, making "AT".
    const at = checkMove(board, null, lay('T', 7, 6), dict);
    expect(at).toMatchObject({ error: null, words: [{ word: 'AT' }] });
    // A blank scores nothing.
    expect(checkMove(board, null, lay('s', 6, 8), dict)).toMatchObject({ error: null, points: 5 });
  });

  it('checks the rack, and adds 40 for using all seven tiles', () => {
    expect(checkMove(empty(), [...'XYZ'], lay('CAT', 6, 5), dict)).toEqual({ error: 'notYours' });
    const seven = checkMove(empty(), [...'RETAINS'], lay('RETAINS', 6, 3), dict);
    expect(seven.error).toBeNull();
    if (seven.error === null) expect(seven.points).toBe(7 * 2 + 40); // seven 1-point letters on the lotus (×2), + 40
  });

  it('a move draws back up to seven and passes the turn; swaps need a full rack in the bag; passes end a stuck game', () => {
    const s = game(empty(), 'CATXXXX', 'DOGYYYY');
    const after = applyXepChu(s, { type: 'PLACE', placements: lay('CAT', 6, 5) }, dict);
    expect(after.scores[0]).toBe(10);
    expect(after.players[0].rack).toHaveLength(RACK_SIZE);
    expect(after.bag.length).toBe(s.bag.length - 3);
    expect(after.current).toBe(1);
    expect(after.lastMove).toEqual([sq(6, 5), sq(6, 6), sq(6, 7)]);
    expect(() => applyXepChu(after, { type: 'PLACE', placements: lay('DOG', 0, 0) }, dict)).toThrow(XepChuError);

    const swapped = applyXepChu(s, { type: 'EXCHANGE', tiles: ['X', 'X'] }, dict);
    expect(swapped.players[0].rack).toHaveLength(RACK_SIZE);
    expect(swapped.bag).toHaveLength(s.bag.length);
    expect(() => applyXepChu({ ...s, bag: s.bag.slice(0, 6) }, { type: 'EXCHANGE', tiles: ['X'] }, dict)).toThrow(XepChuError);
    expect(canExchange({ ...s, bag: s.bag.slice(0, 6) })).toBe(false);

    let stuck = s;
    for (let k = 0; k < 4; k++) stuck = applyXepChu(stuck, { type: 'PASS' }, dict);
    expect(stuck.phase).toBe('over');
    expect(stuck.log.at(-1)).toMatchObject({ type: 'ended', reason: 'stuck' });
  });

  it('using the last tile with the bag empty ends the game: the others’ tiles change hands', () => {
    const s = { ...game(boardWith(['CAT', 6, 5]), 'S', 'QZ'), bag: [] };
    const over = applyXepChu(s, { type: 'PLACE', placements: lay('S', 6, 8) }, dict);
    expect(over.phase).toBe('over');
    expect(over.scores).toEqual([6 + 20, -20]);
    expect(over.wins).toEqual([1, 0]);
    const next = applyXepChu(over, { type: 'NEXT_GAME' }, dict);
    expect(next.game).toBe(2);
    expect(next.current).toBe(1); // players take turns starting
    expect(next.scores).toEqual([0, 0]);
    expect(next.board.every((t) => !t)).toBe(true);
  });

  it('never changes the state it was given', () => {
    const s = game(empty(), 'CATXXXX', 'DOGYYYY');
    const copy = structuredClone(s);
    applyXepChu(s, { type: 'PLACE', placements: lay('CAT', 6, 5) }, dict);
    applyXepChu(s, { type: 'EXCHANGE', tiles: ['X'] }, dict);
    expect(s).toEqual(copy);
  });
});

describe('Xếp Chữ move search', () => {
  const key = (ps: Placement[]) =>
    ps
      .map((p) => `${p.square}:${p.tile}${p.letter ?? ''}`)
      .sort()
      .join('|');

  /** Every way to lay up to all of the rack's tiles in one line from each square: the slow, sure way. */
  function bruteForce(board: (Tile | null)[], rack: string[]): Set<string> {
    const out = new Set<string>();
    const orders: string[][] = [];
    const build = (left: string[], taken: string[]) => {
      if (taken.length > 0) orders.push([...taken]);
      left.forEach((t, k) => build([...left.slice(0, k), ...left.slice(k + 1)], [...taken, t]));
    };
    build(rack, []);
    for (const down of [false, true]) {
      for (let line = 0; line < SIZE; line++) {
        for (let from = 0; from < SIZE; from++) {
          for (const order of orders) {
            const ps: Placement[] = [];
            let j = from;
            for (const t of order) {
              while (j < SIZE && board[down ? j * SIZE + line : line * SIZE + j]) j++;
              if (j >= SIZE) break;
              ps.push({ square: down ? j * SIZE + line : line * SIZE + j, tile: t });
              j++;
            }
            if (ps.length !== order.length) continue;
            if (checkMove(board, rack, ps, dict).error === null) out.add(key(ps));
          }
        }
      }
    }
    return out;
  }

  it('finds exactly the legal moves on an empty board', () => {
    const rack = [...'TEARS'];
    const found = new Set(findMoves(Array(SQUARES).fill(null), rack, dict).map((m) => key(m.placements)));
    expect(found).toEqual(bruteForce(Array(SQUARES).fill(null), rack));
    expect(found.size).toBeGreaterThan(50);
  });

  it('finds exactly the legal moves around words already down', () => {
    const board = boardWith(['QUIET', 6, 4], ['TOE', 6, 8, true], ['NO', 10, 7]);
    const rack = [...'SANE'];
    const found = new Set(findMoves(board, rack, dict).map((m) => key(m.placements)));
    expect(found).toEqual(bruteForce(board, rack));
  });

  it('uses a blank as any letter', () => {
    const moves = findMoves(boardWith(['ZAP', 6, 5]), ['?'], dict);
    expect(moves.some((m) => m.words.includes('ZAPS') && m.placements[0].tile === BLANK && m.placements[0].letter === 'S')).toBe(true);
    expect(moves.every((m) => m.placements.every((p) => p.tile === BLANK && p.letter))).toBe(true);
  });

  it('is quick enough for a room server', () => {
    const board = boardWith(['QUIET', 6, 4], ['TOE', 6, 8, true], ['NO', 10, 7], ['RAIN', 2, 6, true], ['ZAP', 3, 1]);
    const t0 = performance.now();
    const moves = findMoves(board, [...'SEATR?L'], dict);
    const ms = performance.now() - t0;
    expect(moves.length).toBeGreaterThan(100);
    expect(ms).toBeLessThan(2000);
  });
});

describe('Xếp Chữ bots', () => {
  const bots = (count: number, level: 'easy' | 'normal' | 'hard') => PEOPLE.slice(0, count).map((p) => ({ ...p, bot: level }));

  it('only move for bots, and take the best-scoring move (normal)', () => {
    expect(xepChuBotAction(createXepChu({ players: PEOPLE.slice(0, 2), seed: 2 }), dict)).toBeNull();
    const s = game(Array(SQUARES).fill(null), 'ZAXCEIT', 'DOGYYYY');
    const bot: XepChuState = { ...s, players: s.players.map((p) => ({ ...p, bot: 'normal' as const })) };
    const move = xepChuBotAction(bot, dict) as Extract<XepChuAction, { type: 'PLACE' }>;
    const best = Math.max(...findMoves(s.board, s.players[0].rack, dict).map((m) => m.points));
    const check = checkMove(s.board, s.players[0].rack, move.placements, dict);
    expect(check.error === null && check.points).toBe(best);
  });

  it('value the tiles they keep: a blank and an S are good, a lone Q and duplicates are not', () => {
    expect(leaveValue(['?'])).toBeGreaterThan(leaveValue(['V']));
    expect(leaveValue(['S', 'E', 'R'])).toBeGreaterThan(leaveValue(['Q', 'V', 'W']));
    expect(leaveValue(['I', 'I', 'I'])).toBeLessThan(leaveValue(['I', 'N', 'E']));
  });

  it('play whole games at every level without breaking a rule, and every game ends', () => {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      for (let seed = 1; seed <= 3; seed++) {
        let s = createXepChu({ players: bots(2 + (seed % 3), level), seed });
        for (let steps = 0; s.phase === 'playing'; steps++) {
          const action = xepChuBotAction(s, dict);
          expect(action).not.toBeNull();
          s = applyXepChu(s, action!, dict); // throws if a bot ever tries something the rules forbid
          expect(steps).toBeLessThan(300);
        }
        const tiles = s.board.filter(Boolean).length + s.bag.length + s.players.reduce((n, p) => n + p.rack.length, 0);
        expect(tiles).toBe(81);
        expect(s.board.filter(Boolean).length).toBeGreaterThan(20);
      }
    }
  }, 120_000);
});
