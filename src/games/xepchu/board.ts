// Xếp Chữ's board and tiles: our own layout and letter values.
//
// The board is 13×13 (square = row * 13 + col). The middle square is the lotus: the first word must
// cover it, and it doubles that word. The other bonus squares make a lotus-like pattern: ×3 word at the
// corners and the middle of each edge, ×2 word along the diagonals, ×3 and ×2 letter in rings between.

export const SIZE = 13;
export const SQUARES = SIZE * SIZE;
export const CENTER = (SIZE * SIZE - 1) / 2; // 84
export const RACK_SIZE = 7;
/** Using all seven tiles in one move. */
export const ALL_TILES_BONUS = 40;
/** A blank tile, before it's given a letter. */
export const BLANK = '?';

export type Bonus = 'TW' | 'DW' | 'TL' | 'DL' | null; // ×3 word, ×2 word, ×3 letter, ×2 letter

const sq = (r: number, c: number) => r * SIZE + c;
/** The same square in all eight symmetries of the board. */
function mirrored(r: number, c: number): number[] {
  const m = SIZE - 1;
  return [...new Set([sq(r, c), sq(c, r), sq(m - r, c), sq(c, m - r), sq(r, m - c), sq(m - c, r), sq(m - r, m - c), sq(m - c, m - r)])];
}

const BONUS_AT: Bonus[] = Array<Bonus>(SQUARES).fill(null);
const place = (bonus: Bonus, cells: [number, number][]) => {
  for (const [r, c] of cells) for (const s of mirrored(r, c)) BONUS_AT[s] = bonus;
};
place('TW', [
  [0, 0],
  [0, 6],
]);
place('DW', [
  [2, 2],
  [3, 3],
  [6, 6],
]);
place('TL', [
  [1, 5],
  [5, 5],
]);
place('DL', [
  [0, 3],
  [2, 6],
  [4, 4],
  [3, 8],
]);

export const bonusAt = (square: number): Bonus => BONUS_AT[square];

// Tiles: how many of each letter are in the bag, and what each is worth (from how common the letters
// are in English words). 81 tiles in all, two of them blank.
export const TILES: Record<string, { count: number; points: number }> = {
  A: { count: 7, points: 1 },
  B: { count: 2, points: 4 },
  C: { count: 2, points: 3 },
  D: { count: 3, points: 2 },
  E: { count: 9, points: 1 },
  F: { count: 2, points: 4 },
  G: { count: 2, points: 3 },
  H: { count: 2, points: 4 },
  I: { count: 6, points: 1 },
  J: { count: 1, points: 8 },
  K: { count: 1, points: 6 },
  L: { count: 3, points: 2 },
  M: { count: 2, points: 3 },
  N: { count: 5, points: 1 },
  O: { count: 6, points: 1 },
  P: { count: 2, points: 3 },
  Q: { count: 1, points: 10 },
  R: { count: 5, points: 1 },
  S: { count: 4, points: 1 },
  T: { count: 5, points: 1 },
  U: { count: 3, points: 2 },
  V: { count: 1, points: 5 },
  W: { count: 1, points: 5 },
  X: { count: 1, points: 8 },
  Y: { count: 2, points: 4 },
  Z: { count: 1, points: 10 },
  [BLANK]: { count: 2, points: 0 },
};

/** A tile on the rack: a letter A–Z, or BLANK. */
export type RackTile = string;

/** What a rack tile is worth (a blank is worth nothing, whatever letter it stands for). */
export const tilePoints = (tile: RackTile): number => TILES[tile]?.points ?? 0;

/** Every tile in the bag at the start, in a fixed order (shuffled by the game). */
export const ALL_TILES: RackTile[] = Object.entries(TILES).flatMap(([letter, { count }]) => Array<string>(count).fill(letter));

export const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

export const rowOf = (square: number): number => Math.floor(square / SIZE);
export const colOf = (square: number): number => square % SIZE;
