import { useMemo } from 'react';
import type { Lesson } from '../../games/lesson';
import { xepChuLesson } from '../../games/xepchu/lesson';
import { XEPCHU_TEXT } from '../../games/xepchu/text';
import type { Dictionary } from '../../games/xepchu/words';
import { useLang } from '../../i18n/LangContext';
import { LessonBubble, useLesson } from '../Lesson';
import { useDictionary } from './useDictionary';
import { XepChuTable } from './XepChuScreen';

/** Xếp Chữ's guided first game, on the real board (once the dictionary has loaded). */
export function XepChuLesson({ onLeave, onPlay }: { onLeave: () => void; onPlay: () => void }) {
  const dict = useDictionary();
  const { t, uiLang } = useLang();
  if (!dict) {
    return (
      <main className="tl-screen xc-screen">
        <p className="muted">{XEPCHU_TEXT[uiLang].loading}</p>
        <button type="button" className="secondary" onClick={onLeave}>
          {t.back}
        </button>
      </main>
    );
  }
  return <LessonOnBoard dict={dict} onLeave={onLeave} onPlay={onPlay} />;
}

function LessonOnBoard({ dict, onLeave, onPlay }: { dict: Dictionary; onLeave: () => void; onPlay: () => void }) {
  const { t, uiLang } = useLang();
  const lesson = useMemo(() => xepChuLesson(dict), [dict]);
  const run = useLesson(lesson);
  return (
    <XepChuTable
      state={run.state}
      dict={dict}
      me={0}
      onAct={run.act}
      onLeave={onLeave}
      leaveLabel={t.back}
      canDeal={false}
      title={`${XEPCHU_TEXT[uiLang].name} · ${t.tutorialStart}`}
      glowSquares={run.current.glow}
      showGameOver={false}
      top={
        <LessonBubble
          lesson={lesson as Lesson<unknown, unknown>}
          step={run.step}
          wrong={run.wrong}
          busy={run.busy}
          onNext={run.next}
          onPlay={onPlay}
          onExit={onLeave}
        />
      }
    />
  );
}
