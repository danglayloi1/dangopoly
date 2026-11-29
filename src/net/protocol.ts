// The messages between a phone and the room server (online play), as JSON over a WebSocket.
// Shared by the browser (src/) and the server (server/), so both sides agree on the shapes.

import type { PlayerColorId } from '../data/colors';
import type { TokenId } from '../data/tokens';
import type { RulesChoice } from '../engine/game';
import type { Action, BotLevel, Dice, GameState } from '../engine/types';
import type { TienLenAction, TienLenState } from '../games/tienlen/game';
import type { EightsAction, EightsState } from '../games/eights/game';
import type { MauMeAction, MauMeState } from '../games/maume/game';
import type { PhaoAction, PhaoState } from '../games/phao/game';
import type { XepChuAction, XepChuState } from '../games/xepchu/game';

/** Which game a room plays. Rooms from before Tiến lên have none: they play Dangopoly. */
export type GameKind = 'dangopoly' | 'tienlen' | 'eights' | 'maume' | 'phao' | 'xepchu';
export const GAME_KINDS: readonly GameKind[] = ['dangopoly', 'tienlen', 'eights', 'maume', 'phao', 'xepchu'];
export const isGameKind = (v: unknown): v is GameKind => GAME_KINDS.includes(v as GameKind);

/** What a player chooses in the lobby. */
export interface Profile {
  name: string;
  token: TokenId;
  color: PlayerColorId;
}

export type FirstTurn = 'roll' | 'inOrder';

/** Phone → server */
export type ClientMessage =
  | { t: 'create'; profile: Profile; kind?: GameKind } // a new room, with this phone as the host
  | { t: 'look' } // see the room before joining (who's in, which tokens are free)
  | { t: 'join'; profile: Profile }
  | { t: 'rejoin'; key: string } // take back a seat after reconnecting
  | { t: 'profile'; profile: Profile } // change name, token or color in the lobby
  | { t: 'leave' } // give up the seat (lobby only)
  | { t: 'addBot'; level: BotLevel } // host, lobby: a computer player takes a free seat
  | { t: 'removeBot'; seat: number } // host, lobby
  | { t: 'botLevel'; seat: number; level: BotLevel } // host, lobby
  | { t: 'start'; startingCash?: number; firstTurn?: FirstTurn; rules?: RulesChoice } // host only (the options are Dangopoly's)
  | { t: 'act'; action: Action | TienLenAction | EightsAction | MauMeAction | PhaoAction | XepChuAction }
  | { t: 'react'; reaction: ReactionId } // a quick reaction, shown on every phone
  | { t: 'throw'; target: number; item: ThrowItem } // throw something at another player's token, just for fun
  | { t: 'chat'; text: string } // a chat message (kept: the last CHAT_KEEP of them)
  | { t: 'rematch' } // host, after the game: back to the lobby with everyone still seated
  | { t: 'listed'; listed: boolean }; // host: show the room in the public room list, or not

/** One round of the "who goes first" dice; seats are numbered in the final playing order. */
export type FirstTurnRound = { seat: number; dice: Dice }[];

export interface SeatView extends Profile {
  online: boolean; // a computer player is always here
  bot?: BotLevel; // played by the room server
}

/** A chat message; the name and color are kept as they were when it was sent. */
export interface ChatMessage {
  id: number;
  seat: number;
  name: string;
  color: Profile['color'];
  text: string;
  at: number; // ms since 1970
}

export const CHAT_MAX_LENGTH = 200;
export const CHAT_KEEP = 30;

/** The room as one phone sees it. */
export interface RoomView {
  code: string;
  kind: GameKind;
  stage: 'lobby' | 'playing';
  host: number; // seat of the host
  seats: SeatView[]; // in playing order once the game starts (seat = player id)
  you: number | null; // this phone's seat, or null when only watching
  game: GameState | null; // Dangopoly
  tienlen: TienLenState | null; // Tiến lên, with the others' cards hidden (see HIDDEN_CARD)
  eights: EightsState | null; // Crazy Eights, with the others' cards and the deck hidden
  maume?: MauMeState | null; // Màu Mè, the same way (missing from servers before it)
  phao?: PhaoState | null; // Pháo Tết: others' hands, the deck and others' peeks hidden (missing from servers before it)
  xepchu?: XepChuState | null; // Xếp Chữ: others' racks and the bag hidden (missing from servers before it)
  firstTurn: FirstTurnRound[] | null; // the dice that decided the order, if they were rolled
  chat: ChatMessage[]; // the most recent messages, oldest first
  listed: boolean; // shown in the public room list (anyone can find it), not just by its link
  watchers: number; // phones in the room without a seat, just watching
}

/** A room as the public room list shows it (GET /rooms on the room server). */
export interface RoomListing {
  code: string;
  kind?: GameKind; // missing from rooms listed before Tiến lên: Dangopoly
  stage: 'lobby' | 'playing' | 'over';
  host: string; // the host's name
  players: { name: string; token: TokenId; color: PlayerColorId; online: boolean }[];
  watchers: number;
  round: number | null; // during a game: Dangopoly's round, or which game of Tiến lên
  updatedAt: number; // ms since 1970
}

export type ErrorCode =
  | 'noRoom' // no room with this code
  | 'codeTaken' // creating: the code is in use, try another
  | 'full'
  | 'started' // too late to join
  | 'badSeatKey' // rejoin: the seat key isn't known here
  | 'badMessage'
  | 'badProfile'
  | 'tokenTaken'
  | 'colorTaken'
  | 'notHost'
  | 'notEnoughPlayers'
  | 'notYourMove'
  | 'notAllowed'
  | 'tooFast';

/** Server → phone */
export type ServerMessage =
  | { t: 'welcome'; seat: number; key: string } // keep the key to rejoin this seat
  | { t: 'room'; room: RoomView }
  | { t: 'error'; code: ErrorCode }
  | { t: 'reaction'; seat: number; reaction: ReactionId }
  | { t: 'thrown'; from: number; target: number; item: ThrowItem };

/** Quick reactions: emoji, then Nghệ phrases. */
export const REACTIONS = {
  laugh: '😂',
  clap: '👏',
  shock: '😱',
  cry: '😭',
  fire: '🔥',
  party: '🎉',
  cool: '😎',
  think: '🤔',
  angry: '😤',
  pray: '🙏',
  money: '💸',
  love: '❤️',
  deal: '🤝',
  thumbs: '👍',
  sleepy: '😴',
  rangRua: 'Răng rứa?',
  gioiRua: 'Giỏi rứa!',
  meOi: 'Mệ ơi!',
  chiRua: 'Chi rứa trời!',
  choChua: 'Chộ chưa!',
  thoiChet: 'Thôi chết rồi!',
  nhanhLen: 'Nhanh lên mi ơi!',
  ngonLanh: 'Ngon lành!',
} as const;

/** Hand-drawn reactions (see ui/Sticker.tsx), with their words: in Nghệ, like the phrases above. */
export const STICKERS = {
  trauKhoc: 'Hu hu…',
  gaVenh: 'Tau đỉnh chưa!',
  heoRong: 'Hết tiền rồi!',
  keoGayRang: 'Gãy răng!',
  uongChe: 'Uống chè đã',
  trauHuc: 'Húc chừ!',
  depBay: 'Đỡ dép nờ!',
  meMang: 'Mệ mắng cho!',
} as const;

export type StickerId = keyof typeof STICKERS;
export type ReactionId = keyof typeof REACTIONS | StickerId;

export const isStickerId = (v: unknown): v is StickerId => typeof v === 'string' && Object.hasOwn(STICKERS, v);
export const isReactionId = (v: unknown): v is ReactionId => isStickerId(v) || (typeof v === 'string' && Object.hasOwn(REACTIONS, v));

/** Things to throw at another player's token: a slipper (dép), a rotten egg, fish sauce, a live chicken... Just for fun. */
export const THROW_ITEMS = ['dep', 'trung', 'nuocMam', 'ga', 'non', 'banhChung', 'hoa'] as const;
export type ThrowItem = (typeof THROW_ITEMS)[number];
export const isThrowItem = (v: unknown): v is ThrowItem => (THROW_ITEMS as readonly unknown[]).includes(v);

export const MAX_MESSAGE_BYTES = 8 * 1024;

/** In Tiến lên, what a phone gets instead of each card in someone else's hand: it can count them, not see them. */
export const HIDDEN_CARD = -1;

// Room codes: 6 letters and digits without look-alikes (no I, L, O, 0, 1).
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

export function isRoomCode(text: string): boolean {
  return text.length === CODE_LENGTH && [...text].every((c) => CODE_ALPHABET.includes(c));
}

/** A fresh random room code. */
export function newRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** What a player types, made into a code: upper case, spaces and dashes dropped. */
export function normalizeRoomCode(text: string): string {
  return text.toUpperCase().replace(/[\s-]/g, '');
}
