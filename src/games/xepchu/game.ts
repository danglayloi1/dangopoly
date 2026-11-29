// Xếp Chữ, a crossword tile game with English words, as a pure state machine like the other games:
// applyXepChu(state, action, dictionary) -> new state, for whoever's move it is. The input is never changed.
//
// Each player has seven tiles. On your turn, lay tiles in one line (a row or a column), with no gaps
// except squares already filled, so they join the words already on the board (the first word covers the
// lotus in the middle). Every word made, along the line and across it, must be in the dictionary. A
// word scores its letters, with the bonus squares under new tiles counting; using all seven tiles adds
// 40. Then draw back up to seven. Instead, you may swap tiles with the bag (while it holds at least
// seven) or pass. The game ends when someone uses their last tile with the bag empty (they gain the
// others' leftover tiles; the others lose them), or when everyone has passed or swapped twice in a row.

import type { PlayerColorId } from '../../data/colors';
import type { TokenId } from '../../data/tokens';
import { shuffledDeck } from '../../engine/deck';
import type { BotLevel } from '../../engine/types';
import { ALL_TILES, ALL_TILES_BONUS, BLANK, bonusAt, CENTER, colOf, RACK_SIZE, rowOf, SIZE, SQUARES, tilePoints, type RackTile } from './board';
import { isWord, type Dictionary } from './words';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
const LOG_LIMIT = 200;

/** A tile on the board: its letter, and whether it's a blank standing for that letter (worth nothing). */
export interface Tile {
  letter: string;
  blank: boolean;
}

export interface XepChuPlayer {
  name: string;
  token: TokenId;
  color: PlayerColorId;
  bot?: BotLevel;
  rack: RackTile[];
}

/** One tile laid: where, which rack tile, and for a blank the letter it stands for. */
export interface Placement {
  square: number;
  tile: RackTile;
  letter?: string;
}

export type XepChuLog =
  | { type: 'dealt'; game: number }
  | { type: 'placed'; player: number; words: string[]; points: number; tiles: number; allTiles: boolean }
  | { type: 'exchanged'; player: number; count: number }
  | { type: 'passed'; player: number }
  | { type: 'ended'; reason: 'out' | 'stuck'; player: number | null; changes: number[] }; // changes: leftover tiles, per player

export interface XepChuState {
  players: XepChuPlayer[];
  board: (Tile | null)[];
  bag: RackTile[]; // face down; the next tile drawn is the last
  current: number;
  phase: 'playing' | 'over';
  game: number;
  scores: number[]; // this game
  wins: number[]; // games won in the match
  scoreless: number; // passes and swaps in a row
  lastMove: number[]; // the squares just filled
  log: XepChuLog[];
  rngState: number;
}

export type XepChuAction = { type: 'PLACE'; placements: Placement[] } | { type: 'EXCHANGE'; tiles: RackTile[] } | { type: 'PASS' } | { type: 'NEXT_GAME' };

export class XepChuError extends Error {}

export interface NewXepChuPlayer {
  name: string;
  token: TokenId;
  color: PlayerColorId;
  bot?: BotLevel;
}

export function createXepChu({ players, seed }: { players: NewXepChuPlayer[]; seed: number }): XepChuState {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) throw new XepChuError(`Xếp Chữ needs ${MIN_PLAYERS}–${MAX_PLAYERS} players`);
  const state: XepChuState = {
    players: players.map((p) => ({ ...p, rack: [] })),
    board: Array<Tile | null>(SQUARES).fill(null),
    bag: [],
    current: 0,
    phase: 'playing',
    game: 0,
    scores: players.map(() => 0),
    wins: players.map(() => 0),
    scoreless: 0,
    lastMove: [],
    log: [],
    rngState: seed >>> 0,
  };
  deal(state);
  return state;
}

export function applyXepChu(state: XepChuState, action: XepChuAction, dict: Dictionary): XepChuState {
  const s = copyState(state);
  if (action.type === 'NEXT_GAME') {
    if (s.phase !== 'over') throw new XepChuError('The game is still going');
    deal(s);
  } else {
    if (s.phase !== 'playing') throw new XepChuError('The game is over');
    if (action.type === 'PLACE') place(s, action.placements, dict);
    else if (action.type === 'EXCHANGE') exchange(s, action.tiles);
    else {
      s.log.push({ type: 'passed', player: s.current });
      scoreless(s);
    }
  }
  if (s.log.length > LOG_LIMIT) s.log.splice(0, s.log.length - LOG_LIMIT);
  return s;
}

/** Whether the current player may swap tiles: only while the bag holds a full rack. */
export const canExchange = (state: XepChuState): boolean => state.phase === 'playing' && state.bag.length >= RACK_SIZE;

// ---------------------------------------------------------------------------
// Checking and scoring a move.

export interface FormedWord {
  word: string;
  squares: number[];
  points: number;
}

export interface MoveCheck {
  words: FormedWord[];
  points: number; // all words, plus the bonus for using every tile
  error: null;
}

export type MoveProblem = 'empty' | 'notYours' | 'taken' | 'notInLine' | 'gap' | 'center' | 'notJoined' | 'tooShort' | 'notWord';

/**
 * What a move would make and score, or what's wrong with it (`problem`, and for 'notWord' the word).
 * Doesn't check the rack when `rack` is null (the screen previews moves with tiles it's already moved).
 */
export function checkMove(
  board: readonly (Tile | null)[],
  rack: readonly RackTile[] | null,
  placements: readonly Placement[],
  dict: Dictionary,
): MoveCheck | { error: MoveProblem; word?: string } {
  if (placements.length === 0 || placements.length > RACK_SIZE) return { error: 'empty' };
  const squares = placements.map((p) => p.square);
  if (new Set(squares).size !== squares.length) return { error: 'taken' };
  for (const p of placements) {
    if (!Number.isInteger(p.square) || p.square < 0 || p.square >= SQUARES || board[p.square]) return { error: 'taken' };
    if (p.tile === BLANK ? !(typeof p.letter === 'string' && /^[A-Z]$/.test(p.letter)) : !/^[A-Z]$/.test(p.tile)) return { error: 'notYours' };
  }
  if (rack) {
    const left = [...rack];
    for (const p of placements) {
      const i = left.indexOf(p.tile);
      if (i < 0) return { error: 'notYours' };
      left.splice(i, 1);
    }
  }

  const rows = new Set(squares.map(rowOf));
  const cols = new Set(squares.map(colOf));
  if (rows.size > 1 && cols.size > 1) return { error: 'notInLine' };

  const placed = new Map<number, Tile>(placements.map((p) => [p.square, { letter: p.tile === BLANK ? p.letter! : p.tile, blank: p.tile === BLANK }]));
  const tileAt = (sq: number): Tile | null => placed.get(sq) ?? board[sq] ?? null;

  // The direction of the line: across if all in one row (and more than one tile, or a one-tile move that joins across).
  const single = placements.length === 1;
  const across = single ? hasNeighbor(tileAt, squares[0], 1) || !hasNeighbor(tileAt, squares[0], SIZE) : rows.size === 1;
  const step = across ? 1 : SIZE;

  // No gaps between the first and last new tile (squares already filled are fine).
  const first = Math.min(...squares);
  const last = Math.max(...squares);
  for (let sq = first; sq <= last; sq += step) if (!tileAt(sq)) return { error: 'gap' };

  const boardEmpty = board.every((t) => !t);
  if (boardEmpty) {
    if (!squares.includes(CENTER)) return { error: 'center' };
    if (single) return { error: 'tooShort' };
  } else {
    const joins = squares.some((sq) => neighbors(sq).some((n) => board[n])) || (last - first) / step + 1 > placements.length;
    if (!joins) return { error: 'notJoined' };
  }

  const words: FormedWord[] = [];
  const main = wordThrough(tileAt, first, step, placed);
  if (main.squares.length >= 2) words.push(main);
  for (const sq of squares) {
    const cross = wordThrough(tileAt, sq, across ? SIZE : 1, placed);
    if (cross.squares.length >= 2) words.push(cross);
  }
  if (words.length === 0) return { error: 'tooShort' };
  for (const w of words) if (!isWord(dict, w.word)) return { error: 'notWord', word: w.word };

  const points = words.reduce((sum, w) => sum + w.points, 0) + (placements.length === RACK_SIZE ? ALL_TILES_BONUS : 0);
  return { words, points, error: null };
}

function neighbors(sq: number): number[] {
  const r = rowOf(sq);
  const c = colOf(sq);
  const out: number[] = [];
  if (r > 0) out.push(sq - SIZE);
  if (r < SIZE - 1) out.push(sq + SIZE);
  if (c > 0) out.push(sq - 1);
  if (c < SIZE - 1) out.push(sq + 1);
  return out;
}

/** Whether `sq` has a tile next to it along the step (1: left or right, SIZE: above or below). */
function hasNeighbor(tileAt: (sq: number) => Tile | null, sq: number, step: number): boolean {
  const before = step === 1 ? colOf(sq) > 0 : rowOf(sq) > 0;
  const after = step === 1 ? colOf(sq) < SIZE - 1 : rowOf(sq) < SIZE - 1;
  return (before && Boolean(tileAt(sq - step))) || (after && Boolean(tileAt(sq + step)));
}

/** The whole word along `step` through `sq`, and what it scores (bonuses only under new tiles). */
function wordThrough(tileAt: (sq: number) => Tile | null, sq: number, step: number, placed: ReadonlyMap<number, Tile>): FormedWord {
  const canGoBack = (s: number) => (step === 1 ? colOf(s) > 0 : rowOf(s) > 0);
  const canGoOn = (s: number) => (step === 1 ? colOf(s) < SIZE - 1 : rowOf(s) < SIZE - 1);
  let start = sq;
  while (canGoBack(start) && tileAt(start - step)) start -= step;
  const squares: number[] = [];
  for (let s = start; ; s += step) {
    if (!tileAt(s)) break;
    squares.push(s);
    if (!canGoOn(s)) break;
  }
  let sum = 0;
  let times = 1;
  for (const s of squares) {
    const t = tileAt(s)!;
    let value = t.blank ? 0 : tilePoints(t.letter);
    if (placed.has(s)) {
      const bonus = bonusAt(s);
      if (bonus === 'DL') value *= 2;
      if (bonus === 'TL') value *= 3;
      if (bonus === 'DW') times *= 2;
      if (bonus === 'TW') times *= 3;
    }
    sum += value;
  }
  return { word: squares.map((s) => tileAt(s)!.letter).join(''), squares, points: sum * times };
}

// ---------------------------------------------------------------------------

function copyState(state: XepChuState): XepChuState {
  return {
    ...state,
    players: state.players.map((p) => ({ ...p, rack: [...p.rack] })),
    board: [...state.board],
    bag: [...state.bag],
    scores: [...state.scores],
    wins: [...state.wins],
    lastMove: [...state.lastMove],
    log: [...state.log],
  };
}

function shuffle(s: XepChuState, tiles: RackTile[]): RackTile[] {
  const [order, rng] = shuffledDeck(tiles.length, s.rngState);
  s.rngState = rng;
  return order.map((i) => tiles[i]);
}

function draw(s: XepChuState, player: XepChuPlayer): void {
  while (player.rack.length < RACK_SIZE && s.bag.length > 0) player.rack.push(s.bag.pop()!);
}

/** A new game: an empty board, the tiles shuffled, seven each; players take turns starting the games. */
function deal(s: XepChuState): void {
  s.board = Array<Tile | null>(SQUARES).fill(null);
  s.bag = shuffle(s, ALL_TILES);
  for (const p of s.players) {
    p.rack = [];
    draw(s, p);
  }
  s.current = s.game % s.players.length;
  s.game++;
  s.phase = 'playing';
  s.scores = s.players.map(() => 0);
  s.scoreless = 0;
  s.lastMove = [];
  s.log.push({ type: 'dealt', game: s.game });
}

function place(s: XepChuState, placements: Placement[], dict: Dictionary): void {
  const player = s.players[s.current];
  const result = checkMove(s.board, player.rack, placements, dict);
  if (result.error !== null) throw new XepChuError(`Not a move: ${result.error}${result.word ? ` (${result.word})` : ''}`);
  for (const p of placements) {
    s.board[p.square] = { letter: p.tile === BLANK ? p.letter! : p.tile, blank: p.tile === BLANK };
    player.rack.splice(player.rack.indexOf(p.tile), 1);
  }
  s.scores[s.current] += result.points;
  s.lastMove = placements.map((p) => p.square);
  s.scoreless = 0;
  s.log.push({
    type: 'placed',
    player: s.current,
    words: result.words.map((w) => w.word),
    points: result.points,
    tiles: placements.length,
    allTiles: placements.length === RACK_SIZE,
  });
  draw(s, player);
  if (player.rack.length === 0) {
    end(s, 'out', s.current);
    return;
  }
  s.current = (s.current + 1) % s.players.length;
}

function exchange(s: XepChuState, tiles: RackTile[]): void {
  if (!canExchange(s)) throw new XepChuError('The bag is too low to swap');
  if (!Array.isArray(tiles) || tiles.length === 0 || tiles.length > RACK_SIZE) throw new XepChuError('Swap one to seven tiles');
  const player = s.players[s.current];
  const left = [...player.rack];
  for (const t of tiles) {
    const i = left.indexOf(t);
    if (i < 0) throw new XepChuError('That tile is not on this rack');
    left.splice(i, 1);
  }
  player.rack = left;
  draw(s, player);
  s.bag = shuffle(s, [...s.bag, ...tiles]);
  s.log.push({ type: 'exchanged', player: s.current, count: tiles.length });
  scoreless(s);
}

/** A pass or a swap: after everyone has done that twice in a row, the game ends. */
function scoreless(s: XepChuState): void {
  s.scoreless++;
  s.lastMove = [];
  if (s.scoreless >= s.players.length * 2) {
    end(s, 'stuck', null);
    return;
  }
  s.current = (s.current + 1) % s.players.length;
}

const rackValue = (rack: readonly RackTile[]): number => rack.reduce((sum, t) => sum + tilePoints(t), 0);

function end(s: XepChuState, reason: 'out' | 'stuck', player: number | null): void {
  const changes = s.players.map((p) => -rackValue(p.rack));
  if (player !== null) changes[player] = -changes.reduce((sum, c) => sum + c, 0);
  changes.forEach((c, i) => (s.scores[i] += c));
  const best = Math.max(...s.scores);
  s.scores.forEach((score, i) => {
    if (score === best) s.wins[i]++;
  });
  s.phase = 'over';
  s.log.push({ type: 'ended', reason, player, changes });
}

/** The winners of a finished game (more than one on a tie). */
export const winners = (state: XepChuState): number[] => {
  const best = Math.max(...state.scores);
  return state.scores.flatMap((score, i) => (score === best ? [i] : []));
};
