// Xếp Chữ's guided first game: you against Cu Đơ, with fixed racks, so every lesson comes up: the first
// word across the lotus, adding to a word, a letter bonus that counts in two words at once, and the rest
// told at the end. The dictionary is needed to check moves, so the lesson is made once it has loaded.

import type { Lesson } from '../lesson';
import { SIZE } from './board';
import { applyXepChu, createXepChu, type Placement, type XepChuAction, type XepChuState } from './game';
import type { Dictionary } from './words';

const sq = (r: number, c: number) => r * SIZE + c;
const lay = (word: string, r: number, c: number, down = false): Placement[] =>
  [...word].map((tile, k) => ({ square: down ? sq(r + k, c) : sq(r, c + k), tile }));
const PLACE = (placements: Placement[]): XepChuAction => ({ type: 'PLACE', placements });

/** The squares the lesson's own moves fill: the first word, then CATS, then TO. */
export const LESSON_MOVES = {
  cat: lay('CAT', 6, 5),
  hat: [lay('H', 5, 6)[0], lay('T', 7, 6)[0]],
  cats: lay('S', 6, 8),
  to: lay('O', 7, 7),
};

const key = (ps: readonly Placement[]) =>
  ps
    .map((p) => `${p.square}:${p.tile}${p.letter ?? ''}`)
    .sort()
    .join('|');

export function xepChuLesson(dict: Dictionary): Lesson<XepChuState, XepChuAction> {
  return {
    start: (lang) => {
      const s = createXepChu({
        players: [
          { name: lang === 'en' ? 'You' : 'Bạn', token: 'nonLa', color: 'red' },
          { name: 'Cu Đơ', token: 'conTrau', color: 'indigo', bot: 'normal' },
        ],
        seed: 1,
      });
      return {
        ...s,
        players: s.players.map((p, i) => ({ ...p, rack: [...(i === 0 ? 'CATSOED' : 'HTRNLIU')] })),
        bag: [...'EAIONRTLSUDGEAIOMPBY'], // drawn from the end
        current: 0,
        log: [{ type: 'dealt', game: 1 }],
      };
    },
    apply: (state, action) => applyXepChu(state, action, dict),
    same: (made, expected) =>
      made.type === expected.type && (made.type !== 'PLACE' || (expected.type === 'PLACE' && key(made.placements) === key(expected.placements))),
    steps: [
      {
        text: {
          vi: 'Xếp Chữ: xếp chữ thành từ tiếng Anh trên bàn, như ô chữ. Mỗi lượt, đặt vài chữ trên một hàng hoặc một cột, nối với chữ đã có. Mọi từ tạo thành đều phải có trong từ điển, và đều được tính điểm.',
          en: 'Xếp Chữ: build English words on the board, like a crossword. Each turn, lay a few tiles in one row or one column, joined to the tiles already down. Every word you make must be in the dictionary, and every one scores.',
        },
      },
      {
        text: {
          vi: 'Từ đầu tiên phải đi qua ô hoa sen ở giữa (ô đó nhân đôi điểm từ). Xếp CAT: chạm chữ C trên giá rồi chạm ô sáng đầu tiên, rồi A, rồi T. Xong bấm Đặt chữ.',
          en: 'The first word must cross the lotus in the middle (it doubles the word). Lay CAT: tap the C on your rack, then the first glowing square; then A, then T. Then press Play.',
        },
        expect: PLACE(LESSON_MOVES.cat),
        replies: [PLACE(LESSON_MOVES.hat)],
        glow: LESSON_MOVES.cat.map((p) => p.square),
      },
      {
        text: {
          vi: 'Cu Đơ xếp HAT theo cột, dùng chữ A của bạn. Giờ thêm S vào sau CAT để thành CATS: được cả điểm từ CATS.',
          en: 'Cu Đơ laid HAT down the column, using your A. Now add an S after CAT to make CATS: you score the whole word.',
        },
        expect: PLACE(LESSON_MOVES.cats),
        replies: [{ type: 'PASS' }],
        glow: LESSON_MOVES.cats.map((p) => p.square),
      },
      {
        text: {
          vi: 'Cu Đơ bỏ lượt. Ô đỏ nhân ba điểm chữ đặt lên đó. Đặt O vào ô đỏ dưới chữ T: thành TO theo cột và TO theo hàng (với chữ T của HAT), chữ O được nhân ba ở cả hai từ!',
          en: 'Cu Đơ passed. A red square triples the letter placed on it. Put the O on the red square under the T: it makes TO down and TO across (with the T of HAT), and the O counts triple in both!',
        },
        expect: PLACE(LESSON_MOVES.to),
        glow: LESSON_MOVES.to.map((p) => p.square),
      },
      {
        text: {
          vi: 'Giỏi lắm! Còn nữa: ô xanh nhân đôi hoặc nhân ba điểm cả từ, ô vàng nhân đôi chữ; chữ trắng thay được chữ nào cũng được (0 điểm); dùng hết 7 chữ một lượt được thêm 40. Bí thì Đổi chữ với túi, hoặc Bỏ lượt. Hết túi mà ai dùng hết chữ trước là hết ván. Chơi ván thật thôi!',
          en: 'Well done! There’s more: the green and blue squares double or triple a whole word, the ochre ones double a letter; a blank tile can be any letter (worth 0); using all 7 tiles in one turn adds 40. Stuck? Swap tiles with the bag, or pass. The game ends when the bag is empty and someone uses their last tile. Time for a real game!',
        },
      },
    ],
  };
}
