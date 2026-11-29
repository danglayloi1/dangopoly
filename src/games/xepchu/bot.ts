// Computer players for Xếp Chữ: they find every move their rack allows and pick one. Pure and
// deterministic, like the other games' bots, and fair: a bot only knows the board and its own rack.
//
// The search is the classic one for crossword games. For each row (and each column): find the empty
// squares a word can grow from (next to a tile already down, or the lotus on an empty board), work out
// which letters fit each empty square across the line, then walk the word graph letter by letter from the
// rack: first the part left of the starting square (on empty squares nothing else touches), then
// rightwards through it, keeping every complete word. Each move is then scored by the rules themselves.
//
// Hard bots take the best score, counting what the tiles they keep are worth (an S or a blank kept is
// worth a few points; a Q without a U, duplicates, or too many vowels or consonants cost some). Normal
// bots take the best score. Easy bots take an ordinary move, not the best. With no move at all, they swap
// the tiles they like least (or pass).

import type { BotLevel } from '../../engine/types';
import { BLANK, CENTER, RACK_SIZE, SIZE, SQUARES, VOWELS, type RackTile } from './board';
import { canExchange, checkMove, type Placement, type Tile, type XepChuAction, type XepChuState } from './game';
import { childOf, edgesOf, endsWord, follow, letterOf, type Dictionary } from './words';

export interface FoundMove {
  placements: Placement[];
  points: number;
  words: string[];
}

const ALL_LETTERS = (1 << 26) - 1;
const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
const indexOfLetter = (letter: string) => letter.charCodeAt(0) - 65;

/** A number in [0, 1) that depends only on the game: the same game, the same choice. */
function mood(state: XepChuState, salt: number): number {
  let h = Math.imul((state.rngState ^ (state.log.length * 0x9e3779b1) ^ salt) >>> 0, 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32; // unsigned: the XOR on its own can come out negative
}

function wordIn(dict: Dictionary, word: string): boolean {
  let node = dict.root;
  let edge = -1;
  for (let i = 0; i < word.length; i++) {
    edge = follow(dict, node, indexOfLetter(word[i]));
    if (edge === -1) return false;
    node = childOf(edge);
  }
  return word.length > 0 && endsWord(edge);
}

/**
 * Every move this rack can make on this board (each once), scored. `limit` caps how many steps the search
 * may take (a room server's computer time is short); the moves found by then are kept.
 */
export function findMoves(board: readonly (Tile | null)[], rack: readonly RackTile[], dict: Dictionary, limit = Infinity): FoundMove[] {
  const found = new Map<string, Placement[]>();
  const emptyBoard = board.every((t) => !t);
  const tiles = [...rack];
  let steps = 0;

  for (const across of [true, false]) {
    const at = (line: number, j: number) => (across ? line * SIZE + j : j * SIZE + line);
    const perp = across ? SIZE : 1; // one square across the line
    const letterAt = (sq: number) => board[sq]?.letter ?? null;

    // Which letters may go on each empty square, given the tiles across the line from it.
    const allowed = new Int32Array(SQUARES).fill(ALL_LETTERS);
    for (let sq = 0; sq < SQUARES; sq++) {
      if (board[sq]) continue;
      const pos = across ? Math.floor(sq / SIZE) : sq % SIZE; // position across the line
      let before = '';
      for (let k = 1; pos - k >= 0 && letterAt(sq - k * perp); k++) before = letterAt(sq - k * perp)! + before;
      let after = '';
      for (let k = 1; pos + k < SIZE && letterAt(sq + k * perp); k++) after += letterAt(sq + k * perp)!;
      if (!before && !after) continue;
      let mask = 0;
      for (let l = 0; l < 26; l++) if (wordIn(dict, before + LETTERS[l] + after)) mask |= 1 << l;
      allowed[sq] = mask;
    }

    const isAnchor = (sq: number) => {
      if (board[sq]) return false;
      if (emptyBoard) return sq === CENTER;
      const r = Math.floor(sq / SIZE);
      const c = sq % SIZE;
      return (r > 0 && !!board[sq - SIZE]) || (r < SIZE - 1 && !!board[sq + SIZE]) || (c > 0 && !!board[sq - 1]) || (c < SIZE - 1 && !!board[sq + 1]);
    };

    // The word being built: tiles left of the anchor (squares fixed once it's complete) and from it rightwards.
    let line = 0;
    let anchorAt = 0;
    const left: { tile: RackTile; letter?: string }[] = [];
    const right: Placement[] = [];

    const record = () => {
      if (left.length + right.length === 0) return;
      const placements: Placement[] = [...left.map((t, k) => ({ square: at(line, anchorAt - left.length + k), ...t })), ...right.map((p) => ({ ...p }))];
      const key = placements
        .map((p) => `${p.square}:${p.tile}${p.letter ?? ''}`)
        .sort()
        .join('|');
      if (!found.has(key)) found.set(key, placements);
    };

    /** Each way to use a tile for `letter`: the letter itself, or a blank standing for it. */
    const useTile = (letter: string, go: (t: { tile: RackTile; letter?: string }) => void) => {
      for (const t of [{ tile: letter }, { tile: BLANK, letter }]) {
        const k = tiles.indexOf(t.tile);
        if (k < 0) continue;
        tiles.splice(k, 1);
        go(t);
        tiles.splice(k, 0, t.tile);
      }
    };

    // Rightwards from square j, at `node` of the word graph; `ends`: what's laid so far makes a word.
    const extendRight = (j: number, node: number, ends: boolean, placedAny: boolean) => {
      if (++steps > limit) return;
      const sq = j < SIZE ? at(line, j) : -1;
      if (sq === -1 || !board[sq]) {
        if (ends && placedAny && j > anchorAt) record();
        if (sq === -1) return;
      }
      if (board[sq]) {
        const edge = follow(dict, node, indexOfLetter(board[sq]!.letter));
        if (edge !== -1) extendRight(j + 1, childOf(edge), endsWord(edge), placedAny);
        return;
      }
      if (tiles.length === 0) return;
      for (const edge of edgesOf(dict, node)) {
        const l = letterOf(edge);
        if (!(allowed[sq] & (1 << l))) continue;
        useTile(LETTERS[l], (t) => {
          right.push({ square: sq, ...t });
          extendRight(j + 1, childOf(edge), endsWord(edge), true);
          right.pop();
        });
      }
    };

    // Left parts of up to `room` tiles, then the right side from the anchor.
    const leftPart = (node: number, room: number) => {
      if (++steps > limit) return;
      extendRight(anchorAt, node, false, left.length > 0);
      if (room === 0 || tiles.length === 0) return;
      for (const edge of edgesOf(dict, node)) {
        useTile(LETTERS[letterOf(edge)], (t) => {
          left.push(t);
          leftPart(childOf(edge), room - 1);
          left.pop();
        });
      }
    };

    for (line = 0; line < SIZE; line++) {
      for (anchorAt = 0; anchorAt < SIZE; anchorAt++) {
        if (!isAnchor(at(line, anchorAt))) continue;
        if (anchorAt > 0 && board[at(line, anchorAt - 1)]) {
          // Tiles already down just left of the anchor: the word starts with them.
          let start = anchorAt - 1;
          while (start > 0 && board[at(line, start - 1)]) start--;
          let node = dict.root;
          for (let j = start; j < anchorAt && node !== -1; j++) {
            const edge = follow(dict, node, indexOfLetter(board[at(line, j)]!.letter));
            node = edge === -1 ? -1 : childOf(edge);
          }
          if (node !== -1) extendRight(anchorAt, node, false, false);
          continue;
        }
        let room = 0;
        while (room < anchorAt && room < RACK_SIZE - 1 && !board[at(line, anchorAt - room - 1)] && !isAnchor(at(line, anchorAt - room - 1))) room++;
        leftPart(dict.root, room);
      }
    }
  }

  // Score each move with the rules themselves (which also drops anything that slipped through).
  const out: FoundMove[] = [];
  for (const placements of found.values()) {
    const check = checkMove(board, rack, placements, dict);
    if (check.error === null) out.push({ placements, points: check.points, words: check.words.map((w) => w.word) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Choosing.

/** What the tiles kept are worth to a hard bot, in points. */
export function leaveValue(rack: readonly RackTile[]): number {
  let value = 0;
  const counts = new Map<RackTile, number>();
  for (const t of rack) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const [t, n] of counts) {
    if (t === BLANK) value += 8 * n;
    else if (t === 'S') value += 3 + (n - 1);
    else if ('ERANIT'.includes(t)) value += 0.5;
    else if ('QZXJ'.includes(t)) value -= 2;
    if (n > 1 && t !== BLANK && t !== 'S') value -= 2.5 * (n - 1); // duplicates block each other
  }
  if (rack.includes('Q') && !rack.includes('U') && !rack.includes(BLANK)) value -= 7;
  const vowels = rack.filter((t) => VOWELS.has(t)).length;
  const consonants = rack.filter((t) => t !== BLANK && !VOWELS.has(t)).length;
  value -= Math.abs(vowels - consonants * 0.75) * 1.5; // about 3 vowels to 4 consonants is easiest
  return value;
}

const keptAfter = (rack: readonly RackTile[], placements: readonly Placement[]): RackTile[] => {
  const kept = [...rack];
  for (const p of placements) kept.splice(kept.indexOf(p.tile), 1);
  return kept;
};

/** The move for the bot whose turn it is, or null when it's a person's turn (or the game is over). */
export function xepChuBotAction(state: XepChuState, dict: Dictionary, limit = Infinity): XepChuAction | null {
  if (state.phase !== 'playing') return null;
  const me = state.players[state.current];
  if (!me.bot) return null;
  const moves = findMoves(state.board, me.rack, dict, limit);
  if (moves.length === 0) return swapOrPass(state, me.bot);
  return { type: 'PLACE', placements: chooseMove(state, moves, me.rack, me.bot).placements };
}

function chooseMove(state: XepChuState, moves: FoundMove[], rack: readonly RackTile[], level: BotLevel): FoundMove {
  if (level === 'easy') {
    // An ordinary move: somewhere in the lower half of the scores, never the very best.
    const sorted = [...moves].sort((a, b) => a.points - b.points || a.placements.length - b.placements.length);
    const pickAt = Math.floor(mood(state, 1) * Math.max(1, Math.ceil(sorted.length / 2)));
    return sorted[pickAt];
  }
  const endgame = state.bag.length === 0;
  const value = (m: FoundMove) => m.points + (level === 'hard' && !endgame ? leaveValue(keptAfter(rack, m.placements)) : 0);
  return moves.reduce((best, m) => (value(m) > value(best) ? m : best));
}

function swapOrPass(state: XepChuState, level: BotLevel): XepChuAction {
  if (!canExchange(state) || level === 'easy') return { type: 'PASS' };
  const rack = state.players[state.current].rack;
  // Keep a blank, one S and one E; swap everything else.
  const keep = new Set<number>();
  const keepOne = (t: RackTile) => {
    const i = rack.findIndex((x, k) => x === t && !keep.has(k));
    if (i >= 0) keep.add(i);
  };
  keepOne(BLANK);
  keepOne(BLANK);
  keepOne('S');
  keepOne('E');
  const swap = rack.filter((_, k) => !keep.has(k));
  return swap.length > 0 ? { type: 'EXCHANGE', tiles: swap } : { type: 'PASS' };
}
