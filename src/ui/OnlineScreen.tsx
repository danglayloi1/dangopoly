import { useEffect, useState } from 'react';
import { whoseMove } from '../engine/game';
import type { Action, GameState } from '../engine/types';
import { useLang } from '../i18n/LangContext';
import type { GameKind, RoomView } from '../net/protocol';
import { OnlineTienLen } from './tienlen/OnlineTienLen';
import { OnlineEights } from './eights/OnlineEights';
import { OnlineMauMe } from './maume/OnlineMauMe';
import { OnlinePhao } from './phao/OnlinePhao';
import { OnlineXepChu } from './xepchu/OnlineXepChu';
import { useRoom, type RoomState } from '../net/useRoom';
import { BotTalk } from './BotTalk';
import { ChatBox } from './ChatBox';
import { FirstTurnResult } from './FirstTurnResult';
import { GameTable } from './GameTable';
import { LangSwitch, ThemeButton } from './Header';
import { Lobby } from './Lobby';
import { Reactions } from './Reactions';
import { useNow } from './useNow';
import { usePresentation } from './usePresentation';
import { Throws } from './Throws';
import { useChatPopups } from './useChatPopups';
import { useRecordGame } from './useRecordGame';
import { ViewerProvider } from './viewer';
import type { NextGame } from './WinnerPanel';
import { Icon } from './icons';

interface Props {
  code: string;
  creating: boolean;
  kind?: GameKind; // for a new room: what it will play (a room that exists says itself)
  onCreated: () => void; // the new room now exists, so its link can go in the address
  onLeave: (kind: GameKind) => void;
}

/** An online room: the lobby until the host starts, then the game. */
export function OnlineScreen({ code, creating, kind: newKind = 'dangopoly', onCreated, onLeave: leaveAs }: Props) {
  const { t } = useLang();
  const state = useRoom(code, creating);
  const exists = state.room !== null;
  const kind = state.room?.kind ?? newKind;
  const onLeave = () => leaveAs(kind);

  useEffect(() => {
    if (creating && exists) onCreated();
  }, [creating, exists]);

  if (state.missing) {
    return (
      <main className="setup lobby">
        <div className="setup-top lobby-top">
          <button className="secondary small back-button" onClick={onLeave}>
            ← {t.backToMenu}
          </button>
          <span className="spacer" />
          <ThemeButton />
          <LangSwitch />
        </div>
        <p className="lobby-missing">{t.roomMissing(code)}</p>
      </main>
    );
  }
  if (state.room?.stage === 'playing' && state.room.tienlen) {
    return <OnlineTienLen room={state.room} game={state.room.tienlen} state={state} onLeave={onLeave} />;
  }
  if (state.room?.stage === 'playing' && state.room.eights) {
    return <OnlineEights room={state.room} game={state.room.eights} state={state} onLeave={onLeave} />;
  }
  if (state.room?.stage === 'playing' && state.room.maume) {
    return <OnlineMauMe room={state.room} game={state.room.maume} state={state} onLeave={onLeave} />;
  }
  if (state.room?.stage === 'playing' && state.room.phao) {
    return <OnlinePhao room={state.room} game={state.room.phao} state={state} onLeave={onLeave} />;
  }
  if (state.room?.stage === 'playing' && state.room.xepchu) {
    return <OnlineXepChu room={state.room} game={state.room.xepchu} state={state} onLeave={onLeave} />;
  }
  if (state.room?.stage === 'playing' && state.room.game) {
    return <OnlineGame room={state.room} game={state.room.game} state={state} onLeave={onLeave} />;
  }
  return <Lobby code={code} creating={creating} kind={kind} state={state} onLeave={onLeave} />;
}

function OnlineGame({ room, game, state, onLeave }: { room: RoomView; game: GameState; state: RoomState; onLeave: () => void }) {
  const { t } = useLang();
  const presentation = usePresentation(game);
  const dispatch = (action: Action) => state.send({ t: 'act', action });
  const seat = room.you;
  const newBadges = useRecordGame(game, seat === null ? null : [seat], true); // this phone's own player
  // The 😊 palette or the chat: opening one closes the other.
  const [panel, setPanel] = useState<'reactions' | 'chat' | null>(null);
  const chatPopups = useChatPopups(room.chat, seat, panel === 'chat');
  // The dice for who goes first are shown once, at the start (before anyone has moved).
  const [showFirstTurn, setShowFirstTurn] = useState(room.firstTurn !== null && game.log.length <= 1);
  const myMove = seat !== null && whoseMove(game) === seat;

  // Timed games: when this phone's clock says time is up, ask the room to end the game (it checks
  // its own clock; the room also ends it by itself after the next move).
  const timed = game.rules.mode.kind === 'time' && game.phase.kind !== 'gameOver';
  const now = useNow(timed);
  const timeUp = game.rules.mode.kind === 'time' && now >= game.rules.mode.endsAt && game.phase.kind === 'awaitRoll';
  useEffect(() => {
    if (timeUp && seat !== null && !presentation.busy) state.send({ t: 'act', action: { type: 'TIME_UP' } });
  }, [timeUp, seat, presentation.busy]);

  // When it becomes this phone's move: a short buzz, and a mark in the tab title.
  useEffect(() => {
    if (!myMove) return;
    navigator.vibrate?.(120);
    const title = document.title;
    document.title = `🎲 ${t.yourTurn} · ${title}`;
    return () => {
      document.title = title;
    };
  }, [myMove, t.yourTurn]);

  // After the game the host can open a new one in the same room; the others wait for that.
  const next: NextGame | undefined =
    seat === null ? undefined : seat === room.host ? { label: t.rematch, onClick: () => state.send({ t: 'rematch' }) } : { note: t.waitingRematch(room.seats[room.host].name) };

  const status = (
    <span className={`room-chip${state.status === 'open' ? '' : ' warn'}`} title={t.roomTitle(room.code)}>
      {state.status !== 'open' ? (
        t.reconnecting
      ) : seat === null ? (
        <>
          {/* the note at the bottom says it's watching; the chip stays short for small screens */}
          <Icon name="eye" /> {room.code}
        </>
      ) : (
        room.code
      )}
      {room.watchers > 0 && (
        <span className="room-chip-watchers" title={t.watchersCount(room.watchers)} aria-label={t.watchersCount(room.watchers)}>
          {' · '}
          <Icon name="eye" />
          {room.watchers}
        </span>
      )}
    </span>
  );

  return (
    <ViewerProvider value={{ online: true, seat, connected: room.seats.map((s) => s.online) }}>
      <GameTable game={game} dispatch={dispatch} presentation={presentation} onLeave={onLeave} headerExtra={status} next={next} newBadges={newBadges}>
        <Throws throws={state.throws} />
        <BotTalk game={game} busy={presentation.busy} />
        {seat === null && (
          <p className="spectator-note" role="status">
            <Icon name="eye" /> {t.spectating}
          </p>
        )}
        {state.error && state.error !== 'notAllowed' && (
          <p className="online-toast" role="alert">
            {t.onlineErrors[state.error]}
          </p>
        )}
        <Reactions
          room={room}
          reactions={state.reactions}
          onSend={seat === null ? null : (reaction) => state.send({ t: 'react', reaction })}
          open={panel === 'reactions'}
          onOpenChange={(open) => setPanel(open ? 'reactions' : null)}
          chatPopups={chatPopups}
          onOpenChat={() => setPanel('chat')}
          onThrow={seat === null ? null : (target, item) => state.send({ t: 'throw', target, item })}
        />
        <ChatBox
          room={room}
          onSend={seat === null ? null : (text) => state.send({ t: 'chat', text })}
          besideReactions={seat !== null}
          open={panel === 'chat'}
          onOpenChange={(open) => setPanel(open ? 'chat' : null)}
        />
        {showFirstTurn && room.firstTurn && (
          <FirstTurnResult rounds={room.firstTurn} seats={room.seats} onClose={() => setShowFirstTurn(false)} />
        )}
      </GameTable>
    </ViewerProvider>
  );
}
