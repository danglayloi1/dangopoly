import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { BLANK, bonusAt, CENTER, RACK_SIZE, SIZE, SQUARES, tilePoints, type RackTile } from '../../games/xepchu/board';
import { xepChuBotAction } from '../../games/xepchu/bot';
import { applyXepChu, canExchange, checkMove, winners, type Placement, type XepChuAction, type XepChuLog, type XepChuState } from '../../games/xepchu/game';
import { XEPCHU_TEXT, type XepChuText } from '../../games/xepchu/text';
import type { Dictionary } from '../../games/xepchu/words';
import { useLang } from '../../i18n/LangContext';
import { speedFactor } from '../animation';
import { ScreenTop } from '../Header';
import { Icon } from '../icons';
import { colorHex } from '../look';
import { playSound } from '../sound';
import '../tienlen/tienlen.css';
import { TokenIcon } from '../TokenIcon';
import { useDictionary } from './useDictionary';
import './xepchu.css';

const THINK_MS = 1100;
const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));

export function logLine(x: XepChuText, e: XepChuLog, state: XepChuState): string {
  const name = (i: number) => state.players[i].name;
  switch (e.type) {
    case 'dealt':
      return x.dealt(e.game);
    case 'placed':
      return `${x.placed(name(e.player), e.words.join(', '), e.points)}${e.allTiles ? ` · ${x.allTiles}` : ''}`;
    case 'exchanged':
      return x.exchanged(name(e.player), e.count);
    case 'passed':
      return x.passed(name(e.player));
    case 'ended':
      return e.reason === 'out' && e.player !== null ? x.endedOut(name(e.player)) : x.endedStuck;
  }
}

/** The entries added since the last one seen (found by value: online every update is a fresh copy). */
function freshEntries(lastSeen: string | null, log: readonly XepChuLog[]): XepChuLog[] {
  if (lastSeen === null) return [];
  for (let i = log.length - 1; i >= 0; i--) if (JSON.stringify(log[i]) === lastSeen) return log.slice(i + 1);
  return [];
}

/** A game of Xếp Chữ against the computer, on this device: you are the first player. */
export function XepChuScreen({ initial, onLeave }: { initial: XepChuState; onLeave: () => void }) {
  const { uiLang } = useLang();
  const dict = useDictionary();
  const [state, setState] = useState(initial);
  const act = (action: XepChuAction) => dict && setState((s) => applyXepChu(s, action, dict));

  // Computer players move after a pause, so you can follow what they do.
  useEffect(() => {
    if (!dict) return;
    const timer = setTimeout(
      () => {
        const action = xepChuBotAction(state, dict);
        if (action) setState((s) => (s === state ? applyXepChu(s, action, dict) : s));
      },
      THINK_MS * Math.max(speedFactor(), 0.3),
    );
    return () => clearTimeout(timer);
  }, [state, dict]);

  // Dev only: lets the screenshot script see and drive the game.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __xepchu?: unknown }).__xepchu = { get: () => state, act, set: setState };
  });

  return <XepChuTable state={state} dict={dict} me={0} onAct={act} onLeave={onLeave} leaveLabel={XEPCHU_TEXT[uiLang].toMenu} canDeal />;
}

interface TableProps {
  state: XepChuState;
  dict: Dictionary | null; // null while loading
  me: number | null; // this device's player; null when only watching
  onAct: (action: XepChuAction) => void;
  onLeave: () => void;
  leaveLabel: string;
  canDeal: boolean;
  waitingFor?: string;
  connected?: readonly boolean[];
  title?: string;
  glowSquares?: readonly number[]; // squares a lesson points at
  showGameOver?: boolean;
  top?: ReactNode;
  children?: ReactNode;
}

/** A tile placed this turn but not played yet: which rack tile went where (and a blank's letter). */
interface Pending {
  square: number;
  index: number; // in the rack
  letter?: string;
}

/** The board in the middle, the scores above, your rack and buttons below. */
export function XepChuTable({
  state,
  dict,
  me,
  onAct,
  onLeave,
  leaveLabel,
  canDeal,
  waitingFor,
  connected,
  title,
  glowSquares = [],
  showGameOver = true,
  top,
  children,
}: TableProps) {
  const { uiLang } = useLang();
  const x = XEPCHU_TEXT[uiLang];
  const [pending, setPending] = useState<Pending[]>([]);
  const [chosen, setChosen] = useState<number | null>(null); // a rack tile picked up
  const [askLetter, setAskLetter] = useState<{ square: number; index: number } | null>(null); // a blank being placed
  const [swapping, setSwapping] = useState<number[] | null>(null); // rack tiles picked to swap
  const [order, setOrder] = useState<number[] | null>(null); // the rack's shown order after a shuffle
  const lastSeen = useRef<string | null>(JSON.stringify(state.log.at(-1) ?? null));

  const mine = me === null ? null : state.players[me];
  const myTurn = me !== null && state.phase === 'playing' && state.current === me;
  const turnOf = state.players[state.current];

  // A new turn or game, or the rack changing: start the turn fresh.
  const rackKey = mine?.rack.join('') ?? '';
  useEffect(() => {
    setPending([]);
    setChosen(null);
    setAskLetter(null);
    setSwapping(null);
    setOrder(null);
  }, [state.current, state.game, rackKey]);

  // Sounds for what just happened.
  useEffect(() => {
    const fresh = freshEntries(lastSeen.current, state.log);
    lastSeen.current = JSON.stringify(state.log.at(-1) ?? null);
    if (fresh.some((e) => e.type === 'ended')) playSound('win');
    else if (fresh.some((e) => e.type === 'placed' && e.allTiles)) playSound('coins');
    else if (fresh.some((e) => e.type === 'placed')) playSound('card');
    else if (fresh.some((e) => e.type === 'exchanged' || e.type === 'dealt')) playSound('whoosh');
  }, [state.log]);

  const rack = mine?.rack ?? [];
  const shown = (order ?? rack.map((_, i) => i)).filter((i) => i < rack.length);
  const usedIndexes = new Set(pending.map((p) => p.index));
  const placements: Placement[] = pending.map((p) =>
    rack[p.index] === BLANK ? { square: p.square, tile: BLANK, letter: p.letter } : { square: p.square, tile: rack[p.index] },
  );
  const check = useMemo(() => (dict && placements.length > 0 ? checkMove(state.board, rack, placements, dict) : null), [dict, state.board, rack, placements]);
  const pendingAt = new Map(pending.map((p) => [p.square, p]));
  const lastMove = new Set(state.lastMove);
  const firstMove = state.board.every((tile) => !tile);

  const tapSquare = (sq: number) => {
    if (!myTurn || swapping) return;
    const here = pendingAt.get(sq);
    if (here) {
      setPending(pending.filter((p) => p.square !== sq)); // back to the rack
      return;
    }
    if (chosen === null || state.board[sq]) return;
    if (rack[chosen] === BLANK) setAskLetter({ square: sq, index: chosen });
    else setPending([...pending, { square: sq, index: chosen }]);
    setChosen(null);
  };

  const tapRack = (index: number) => {
    if (!myTurn) return;
    if (swapping) {
      setSwapping(swapping.includes(index) ? swapping.filter((i) => i !== index) : [...swapping, index]);
      return;
    }
    if (usedIndexes.has(index)) return;
    setChosen(chosen === index ? null : index);
  };

  const play = () => {
    if (!check || check.error !== null) return;
    onAct({ type: 'PLACE', placements });
    setPending([]);
  };

  const shuffle = () => {
    const ids = shown.slice();
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    setOrder(ids);
  };

  const status =
    state.phase === 'over'
      ? x.gameOver
      : !myTurn
        ? x.thinking(turnOf.name)
        : !dict
          ? x.loading
          : swapping
            ? x.swapHint
            : check && check.error !== null
              ? `${x.problems[check.error]}${check.word ? ` ${check.word}` : ''}`
              : check
                ? x.words(check.words.map((w) => `${w.word} (${w.points})`).join(', '))
                : firstMove
                  ? `${x.firstHint} ${x.hint}`
                  : x.hint;
  const statusPlayer = myTurn || state.phase === 'over' ? mine : turnOf;
  const recent = state.log.slice(-3).reverse();

  return (
    <main className="tl-screen xc-screen">
      <ScreenTop title={title ?? `${x.name} · ${x.game(state.game)}`} onBack={onLeave} />
      {top}

      <ul className="xc-scores">
        {state.players.map((p, i) => (
          <li
            key={i}
            className={`xc-score${state.current === i && state.phase === 'playing' ? ' current' : ''}${connected && !connected[i] ? ' away' : ''}`}
            style={{ '--player': colorHex(p.color) } as CSSProperties}
          >
            <TokenIcon token={p.token} color={colorHex(p.color)} size={26} />
            <span className="xc-score-name">
              {p.name}
              {i === me && connected ? ` (${x.you})` : ''}
            </span>
            <strong className="xc-score-points">{state.scores[i]}</strong>
            <span className="xc-score-tiles" aria-label={x.tiles(p.rack.length)}>
              {p.rack.length}
            </span>
          </li>
        ))}
      </ul>

      <div className="xc-board-wrap">
        <div className="xc-board" role="grid" aria-label={x.board}>
          {Array.from({ length: SQUARES }, (_, sq) => {
            const tile = state.board[sq];
            const p = pendingAt.get(sq);
            const bonus = bonusAt(sq);
            const glow = glowSquares.includes(sq);
            const content = tile ? (
              <TileFace letter={tile.letter} blank={tile.blank} />
            ) : p ? (
              <TileFace letter={rack[p.index] === BLANK ? p.letter! : rack[p.index]} blank={rack[p.index] === BLANK} />
            ) : sq === CENTER ? (
              <span className="xc-lotus" aria-hidden="true">
                ✿
              </span>
            ) : bonus ? (
              <span className="xc-bonus-label">{x.bonus[bonus]}</span>
            ) : null;
            return (
              <button
                key={sq}
                type="button"
                role="gridcell"
                className={`xc-square${bonus ? ` b-${bonus}` : ''}${tile ? ' filled' : ''}${p ? ' pending' : ''}${lastMove.has(sq) ? ' last' : ''}${glow ? ' glow' : ''}${chosen !== null && !tile && !p && myTurn ? ' target' : ''}`}
                onClick={() => tapSquare(sq)}
                disabled={!myTurn || Boolean(tile)}
                aria-label={`${String.fromCharCode(65 + (sq % SIZE))}${Math.floor(sq / SIZE) + 1}${tile ? ` ${tile.letter}` : p ? ' …' : bonus ? ` ${x.bonus[bonus]}` : ''}`}
              >
                {content}
              </button>
            );
          })}
        </div>
      </div>

      <p className="xc-bagline">
        <span className="badge">{x.bag(state.bag.length)}</span>
        {state.phase === 'playing' && (
          <span className={`tl-turn xc-turn${myTurn ? ' mine' : ''}`} style={{ '--player': colorHex(turnOf.color) } as CSSProperties}>
            <TokenIcon token={turnOf.token} color={colorHex(turnOf.color)} size={22} />
            {myTurn ? x.yourTurn : x.turnOf(turnOf.name)}
          </span>
        )}
      </p>

      <ul className="tl-log" aria-live="polite">
        {recent.map((e, k) => (
          <li key={`${state.log.length - k}-${e.type}`}>{logLine(x, e, state)}</li>
        ))}
      </ul>

      {mine && (
        <section className={`tl-me xc-me${myTurn ? ' current' : ''}`} style={{ '--player': colorHex(mine.color) } as CSSProperties}>
          <p className={`tl-status${check && check.error !== null ? ' xc-problem' : ''}`} role="status">
            {statusPlayer && <TokenIcon token={statusPlayer.token} color={colorHex(statusPlayer.color)} size={24} />} {status}
          </p>
          {askLetter ? (
            <div className="xc-letters" role="group" aria-label={x.pickLetter}>
              <p>{x.pickLetter}</p>
              <div>
                {LETTERS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    className="xc-letter"
                    onClick={() => {
                      setPending([...pending, { square: askLetter.square, index: askLetter.index, letter: l }]);
                      setAskLetter(null);
                    }}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <button type="button" className="secondary" onClick={() => setAskLetter(null)}>
                {x.cancel}
              </button>
            </div>
          ) : (
            <div className="xc-rack" role="group" aria-label={x.rack}>
              {shown.map((i) => (
                <button
                  key={i}
                  type="button"
                  className={`xc-rack-tile${chosen === i ? ' chosen' : ''}${usedIndexes.has(i) ? ' used' : ''}${swapping?.includes(i) ? ' swap' : ''}`}
                  onClick={() => tapRack(i)}
                  disabled={!myTurn || (usedIndexes.has(i) && !swapping)}
                  aria-pressed={chosen === i || swapping?.includes(i) === true}
                  aria-label={rack[i] === BLANK ? x.pickLetter : rack[i]}
                >
                  <TileFace letter={rack[i] === BLANK ? '' : rack[i]} blank={rack[i] === BLANK} />
                </button>
              ))}
              {Array.from({ length: Math.max(0, RACK_SIZE - shown.length) }, (_, k) => (
                <span key={`gap-${k}`} className="xc-rack-gap" aria-hidden="true" />
              ))}
            </div>
          )}
          {state.phase === 'playing' && !askLetter && (
            <div className="tl-actions xc-actions">
              {swapping ? (
                <>
                  <button type="button" className="secondary" onClick={() => setSwapping(null)}>
                    {x.cancel}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={swapping.length === 0}
                    onClick={() => {
                      onAct({ type: 'EXCHANGE', tiles: swapping.map((i) => rack[i]) });
                      setSwapping(null);
                    }}
                  >
                    {x.swapThese(swapping.length)}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="secondary" onClick={shuffle} disabled={!myTurn}>
                    {x.shuffle}
                  </button>
                  {pending.length > 0 ? (
                    <button type="button" className="secondary" onClick={() => setPending([])}>
                      {x.recall}
                    </button>
                  ) : (
                    <>
                      <button type="button" className="secondary" onClick={() => setSwapping([])} disabled={!myTurn || !canExchange(state)}>
                        {x.swap}
                      </button>
                      <button type="button" className="secondary" onClick={() => onAct({ type: 'PASS' })} disabled={!myTurn}>
                        {x.pass}
                      </button>
                    </>
                  )}
                  <button type="button" className="primary" onClick={play} disabled={!myTurn || !check || check.error !== null}>
                    {check && check.error === null ? x.playFor(check.points) : x.play}
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      )}

      {state.phase === 'over' && showGameOver && (
        <GameOver
          state={state}
          x={x}
          onNext={canDeal ? () => onAct({ type: 'NEXT_GAME' }) : null}
          waitingFor={waitingFor}
          onLeave={onLeave}
          leaveLabel={leaveLabel}
        />
      )}
      {children}
    </main>
  );
}

/** A letter tile: cream, with its letter and what it's worth (a blank shows its letter in a lighter ink, and 0). */
export function TileFace({ letter, blank }: { letter: string; blank: boolean }) {
  return (
    <span className={`xc-tile${blank ? ' blank' : ''}`}>
      <span className="xc-tile-letter">{letter}</span>
      <span className="xc-tile-points">{blank ? '' : tilePoints(letter as RackTile) || ''}</span>
    </span>
  );
}

interface GameOverProps {
  state: XepChuState;
  x: XepChuText;
  onNext: (() => void) | null;
  waitingFor?: string;
  onLeave: () => void;
  leaveLabel: string;
}

/** After a game: the scores (with the leftover tiles), the winners, and the match so far. */
function GameOver({ state, x, onNext, waitingFor, onLeave, leaveLabel }: GameOverProps) {
  const ended = [...state.log].reverse().find((e) => e.type === 'ended');
  const top = winners(state);
  const ranked = state.players.map((p, i) => ({ p, i })).sort((a, b) => state.scores[b.i] - state.scores[a.i]);
  return (
    <section className="tl-over" role="dialog" aria-label={x.gameOver}>
      <div className="tl-over-card">
        <h2>
          <Icon name="trophy" /> {x.gameOver}
        </h2>
        <p className="xc-winner">{x.winner(top.map((i) => state.players[i].name).join(', '))}</p>
        <ol className="tl-ranking">
          {ranked.map(({ p, i }) => (
            <li key={i} style={{ '--player': colorHex(p.color) } as CSSProperties}>
              <span className="tl-rank-place">{top.includes(i) ? '★' : ''}</span>
              <TokenIcon token={p.token} color={colorHex(p.color)} size={28} />
              <span className="tl-rank-name">
                {p.name}
                {ended?.type === 'ended' && ended.changes[i] !== 0 && <small className="muted"> ({x.leftover(ended.changes[i])})</small>}
              </span>
              <span className="tl-rank-points">
                {x.points}: <strong>{state.scores[i]}</strong> · {x.wins}: {state.wins[i]}
              </span>
            </li>
          ))}
        </ol>
        {!onNext && waitingFor && <p className="muted tl-waiting">{x.waitingDeal(waitingFor)}</p>}
        <div className="tl-over-actions">
          <button type="button" className="secondary" onClick={onLeave}>
            {leaveLabel}
          </button>
          {onNext && (
            <button type="button" className="primary big" onClick={onNext} autoFocus>
              {x.nextGame} →
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
