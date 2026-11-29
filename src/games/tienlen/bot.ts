// Computer players for Tiến lên: given the game, the move for the bot whose turn it is. Pure and
// deterministic, like Dangopoly's bots, so they can be tested and replayed.
//
// Normal and hard bots plan their hand: they split it into the fewest plays that empty it (straights,
// pairs in a row, sets, pairs, singles), counting 2s and bombs as nearly free (they win the lead back)
// and lonely low cards as extra costly (they're hard to get rid of). Then every move is judged by the
// plan it leaves: lead whatever shortens the plan most (low cards and long runs first), answer only
// with plays that fit the plan, and keep 2s and bombs for when they matter. Hard bots also finish
// cleverly: they remember the cards played, so they know which plays nobody can beat any more, play
// those first when only one beatable play is left, and stop someone about to go out at any cost. Easy
// bots are careless: the cheapest play, now and then a pass.

import type { BotLevel } from '../../engine/types';
import { byStrength, rankOf, TWO, type Card } from './cards';
import { combosIn, type Combo } from './combos';
import { legalPlays, type TienLenAction, type TienLenState } from './game';

const isBomb = (c: Combo): boolean => c.kind === 'quad' || (c.kind === 'pairRun' && c.size >= 3);
const hasTwo = (c: Combo): boolean => c.cards.some((card) => rankOf(card) === TWO);
/** 2s and bombs: plays that usually win the round, so they cost little in a plan. */
const isControl = (c: Combo): boolean => hasTwo(c) || isBomb(c);

/** A number in [0, 1) that depends only on the game: the same game, the same choice. */
function mood(state: TienLenState, salt: number): number {
  let h = Math.imul((state.rngState ^ (state.log.length * 0x9e3779b1) ^ salt) >>> 0, 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32; // unsigned: the XOR on its own can come out negative
}

// ---------------------------------------------------------------------------
// What's still out there: the cards that aren't in this hand and haven't been played this game (with
// fewer than four players, the cards left in the box count too: the bot can't know where they are).

export type Outside = ReadonlySet<Card>;

/**
 * The cards a bot can't see this game. Hard bots remember what has been played; normal bots don't, so for
 * them everything not in their hand is still out there.
 */
export function outsideCards(state: TienLenState, remember = true): Set<Card> {
  const mine = new Set(state.players[state.current].hand);
  const lastDeal = state.log.map((e) => e.type).lastIndexOf('dealt');
  const played = new Set(remember ? state.log.slice(lastDeal + 1).flatMap((e) => (e.type === 'played' ? e.cards : [])) : []);
  const out = new Set<Card>();
  for (let c = 0; c < 52; c++) if (!mine.has(c) && !played.has(c)) out.add(c);
  return out;
}

const countAbove = (outside: Outside, rank: number, above: Card): number =>
  [0, 1, 2, 3].filter((k) => outside.has(rank * 4 + k) && rank * 4 + k > above).length;

/**
 * Whether nobody can beat this play with the cards still out there (a boss: it wins the round). Same-shape
 * plays are checked exactly; bombs are checked for 2s (and for the bombs themselves).
 */
export function isBoss(c: Combo, outside: Outside): boolean {
  const r = rankOf(c.top);
  const has = (rank: number, n: number, above = -1) => countAbove(outside, rank, above) >= n;
  const someBomb = () => {
    for (let rank = 0; rank < TWO; rank++) if (has(rank, 4)) return true;
    for (let start = 0; start + 2 < TWO; start++) if (has(start, 2) && has(start + 1, 2) && has(start + 2, 2)) return true;
    return false;
  };
  switch (c.kind) {
    case 'single':
      if (r === TWO && someBomb()) return false;
      for (let rank = r; rank <= TWO; rank++) if (has(rank, 1, c.top)) return false;
      return true;
    case 'pair':
    case 'triple': {
      const n = c.kind === 'pair' ? 2 : 3;
      if (r === TWO && c.kind === 'pair' && someBomb()) return false;
      if (countAbove(outside, r, -1) >= n && [0, 1, 2, 3].some((k) => outside.has(r * 4 + k) && r * 4 + k > c.top)) return false;
      for (let rank = r + 1; rank <= TWO; rank++) if (has(rank, n)) return false;
      return true;
    }
    case 'straight':
    case 'pairRun': {
      const per = c.kind === 'straight' ? 1 : 2;
      for (let top = r; top < TWO; top++) {
        const low = top - c.size + 1;
        if (low < 0) continue;
        let ok = true;
        for (let rank = low; rank < top && ok; rank++) ok = has(rank, per);
        if (ok && has(top, per, top === r ? c.top : -1)) return false;
      }
      return !(c.kind === 'pairRun' && someBomb() && c.size === 3);
    }
    case 'quad':
      for (let rank = r + 1; rank < TWO; rank++) if (has(rank, 4)) return false;
      return true;
  }
}

// ---------------------------------------------------------------------------
// Planning a hand.

/**
 * What one play in a plan costs: about one turn with the lead. A boss wins the lead back, so it costs
 * little; so do 2s and bombs. Lonely low cards cost more: they're hard to get rid of.
 */
function weight(c: Combo, outside: Outside): number {
  if (isBoss(c, outside)) return 0.3;
  if (isControl(c)) return 0.5;
  const top = rankOf(c.top);
  if (c.kind === 'single') return top >= 10 ? 0.9 : top <= 4 ? 1.3 : 1.1;
  if (c.kind === 'pair' && top <= 3) return 1.1;
  return 1;
}

export interface Plan {
  score: number; // the sum of the plays' weights: lower is a hand closer to going out
  plays: Combo[];
}

const planCache = new Map<string, Plan>();
const CACHE_LIMIT = 20000;

/**
 * The best way to split a hand into plays, given the cards still out there. Exact: it always places the
 * lowest card left, trying every play that holds it (as found by combosIn on what's left), with the
 * results kept per set of cards.
 */
export function planHand(hand: readonly Card[], outside: Outside, outsideKey = [...outside].sort((a, b) => a - b).join('.')): Plan {
  const cards = [...hand].sort(byStrength);
  const key = `${cards.join(',')}|${outsideKey}`;
  const cached = planCache.get(key);
  if (cached) return cached;
  let best: Plan;
  if (cards.length === 0) best = { score: 0, plays: [] };
  else {
    const lowest = cards[0];
    best = { score: Infinity, plays: [] };
    for (const c of combosIn(cards)) {
      if (!c.cards.includes(lowest)) continue;
      const rest = planHand(
        cards.filter((x) => !c.cards.includes(x)),
        outside,
        outsideKey,
      );
      const score = weight(c, outside) + rest.score;
      if (score < best.score) best = { score, plays: [c, ...rest.plays] };
    }
  }
  if (planCache.size >= CACHE_LIMIT) planCache.clear();
  planCache.set(key, best);
  return best;
}

const without = (hand: readonly Card[], c: Combo): Card[] => hand.filter((x) => !c.cards.includes(x));

// ---------------------------------------------------------------------------

/** The move for the bot whose turn it is, or null when it's a person's turn (or the game is over). */
export function tienLenBotAction(state: TienLenState): TienLenAction | null {
  if (state.phase !== 'playing') return null;
  const me = state.players[state.current];
  if (!me.bot) return null;
  const plays = legalPlays(state);
  if (me.bot === 'easy') return easyMove(state, plays);
  return plannedMove(state, plays, me.bot);
}

function plannedMove(state: TienLenState, plays: Combo[], level: BotLevel): TienLenAction {
  const hand = state.players[state.current].hand;
  const others = state.players.filter((p, i) => i !== state.current && p.place === null);
  const fewest = Math.min(...others.map((p) => p.hand.length));
  const danger = fewest <= (level === 'hard' ? 3 : 2);
  const outside = outsideCards(state, level === 'hard');
  const key = [...outside].sort((a, b) => a - b).join('.');
  const planOfHand = (cards: readonly Card[]) => planHand(cards, outside, key);
  const now = planOfHand(hand);
  const boss = (c: Combo) => isBoss(c, outside);

  // The whole hand in one go: done.
  const out = plays.find((c) => c.cards.length === hand.length);
  if (out) return { type: 'PLAY', cards: out.cards };

  const after = (c: Combo) => planOfHand(without(hand, c)).score;
  const nonBoss = now.plays.filter((c) => !boss(c)).length;
  const short = now.plays.length <= (level === 'hard' ? 3 : 2); // close to going out: the 2s can come out

  if (!state.table) {
    // At most one play left that can be beaten: play the sure ones first, and the last one goes out after them.
    if (nonBoss <= 1) {
      const sure = plays.filter((c) => boss(c) && planOfHand(without(hand, c)).plays.length < now.plays.length);
      if (sure.length > 0) return { type: 'PLAY', cards: sure.reduce((a, b) => (b.cards.length > a.cards.length ? b : a)).cards };
    }
    // Lead what shortens the plan most, low cards first; keep 2s and bombs unless it's nearly over.
    // Someone down to one card: don't lead a single they could beat (lead the highest, if nothing else).
    const cost = (c: Combo) => {
      let total = after(c) + rankOf(c.top) * 0.01;
      if (isControl(c) && !danger && !short) total += 1.5;
      if (fewest === 1 && c.kind === 'single' && !boss(c)) total += 3 - rankOf(c.top) * 0.2;
      if (fewest === 2 && c.kind === 'pair' && !boss(c)) total += 1;
      return total;
    };
    const best = plays.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    return { type: 'PLAY', cards: best.cards };
  }

  const table = state.table.combo;
  const tableTwo = hasTwo(table) && (table.kind === 'single' || table.kind === 'pair');
  const by = state.players[state.table.by];
  const nearlyOut = fewest <= 1 || (by.place === null && by.hand.length <= 2);
  // A play is worth making if it doesn't make the plan longer (it plays one of the plan's plays).
  const scored = plays.map((c) => {
    let cost = after(c) - now.score; // about −weight(c) for a play from the plan; more when it breaks things up
    if (isControl(c) && !tableTwo && !danger && !short) cost += 1.2; // save 2s and bombs
    if (isBomb(c) && tableTwo) cost -= 0.6; // chopping a 2 is what bombs are for
    if (boss(c) && nonBoss >= 1) cost -= 0.4; // winning the round lets a weak play out next
    cost += rankOf(c.top) * 0.01;
    return { c, cost };
  });
  if (scored.length === 0) return { type: 'PASS' };
  const best = scored.reduce((a, b) => (b.cost < a.cost ? b : a));
  // Stop someone about to go out at any cost (hard), or when it barely hurts (normal).
  const limit = nearlyOut ? (level === 'hard' ? 2 : 0.5) : danger ? 0 : -0.2;
  return best.cost <= limit ? { type: 'PLAY', cards: best.c.cards } : { type: 'PASS' };
}

// ---------------------------------------------------------------------------
// Easy bots: the cheapest play, without much thought.

const SPLIT_COST = 25; // what breaking up a pair, triple or four costs, in card numbers

function easyMove(state: TienLenState, plays: Combo[]): TienLenAction {
  const hand = state.players[state.current].hand;
  if (!state.table) {
    // The lowest card, with whatever goes with it; 2s and bombs last.
    const cost = (c: Combo) =>
      c.cards.length === hand.length ? -1000 : rankOf(c.cards[0]) * 10 + rankOf(c.top) - c.cards.length * 3 + (isControl(c) ? 200 : 0);
    const best = plays.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    return { type: 'PLAY', cards: best.cards };
  }
  if (plays.length === 0 || mood(state, 1) < 0.15) return { type: 'PASS' }; // with a play on the table, passing is always allowed
  const cost = (c: Combo) => {
    let total = c.top;
    for (const card of c.cards) {
      const sameRank = hand.filter((h) => rankOf(h) === rankOf(card)).length;
      if (sameRank > c.cards.filter((x) => rankOf(x) === rankOf(card)).length) total += SPLIT_COST;
    }
    return total;
  };
  const best = plays.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  return { type: 'PLAY', cards: best.cards };
}

/** For tests: how a hand would be split (the plan's plays, weakest first), with every other card unseen. */
export const planOf = (hand: readonly Card[]): Combo[] =>
  planHand(hand, new Set(Array.from({ length: 52 }, (_, c) => c).filter((c) => !hand.includes(c)))).plays;
