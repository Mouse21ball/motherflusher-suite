import { useCallback, useEffect, useRef, useState } from "react";
import { BoxChevyTable } from "@/components/boxChevy/BoxChevyTable";
import { BoxChevyActionBar } from "@/components/boxChevy/BoxChevyActionBar";
import { PracticeAgeGate, PracticeHandEnd, PracticeHeader } from "@/components/practice/PracticeShell";
import { usePracticeTable } from "@/lib/practice/usePracticeTable";
import { BoxChevyRules } from "@shared/engine/modeRules";

// Box Chevy practice (wave 5, D-01): the live table and action bar, driven
// locally by the server's own rules (made-hand auto-fold at DECLARE included).
// Bots only, practice chips, no network, no XP, currency, missions,
// championship or mastery credit.

function PracticeBoxChevyTable() {
  const { state, handleAction, myId, actionError, resetStacks, heroBusted } = usePracticeTable(BoxChevyRules);
  const me = state.players.find(p => p.id === myId);
  const phase = state.phase;
  const isDrawPhase = phase === "DRAW_1" || phase === "DRAW_2" || phase === "DRAW_3";
  const isMyTurn = state.activePlayerId === myId || phase === "WAITING" || phase === "DECLARE";
  const maxSelect = isDrawPhase ? (phase === "DRAW_1" ? 3 : phase === "DRAW_2" ? 2 : 1) : 0;

  const [selectedCards, setSelectedCards] = useState<Set<number>>(new Set());
  useEffect(() => { setSelectedCards(new Set()); }, [phase]);
  const handleCardClick = useCallback((index: number) => {
    if (!isDrawPhase) return;
    setSelectedCards(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else if (next.size < maxSelect) next.add(index);
      return next;
    });
  }, [isDrawPhase, maxSelect]);

  const [actionLocked, setActionLocked] = useState(false);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (lockTimer.current) clearTimeout(lockTimer.current); }, []);
  const act = useCallback((action: string, payload?: unknown) => {
    handleAction(action, payload);
    if (!["restart", "ante"].includes(action)) {
      setActionLocked(true);
      if (lockTimer.current) clearTimeout(lockTimer.current);
      lockTimer.current = setTimeout(() => setActionLocked(false), 280);
    }
  }, [handleAction]);

  // The hero's draw transaction (Safeguard C): the slots the table animates.
  const [heroDrawTx, setHeroDrawTx] = useState<{ seq: number; indices: number[] } | null>(null);
  const draw = useCallback((indices: number[]) => {
    setHeroDrawTx({ seq: (me?.drawSeq ?? 0) + 1, indices });
    act("draw", indices);
    setSelectedCards(new Set());
  }, [act, me?.drawSeq]);

  const lastMessage = state.messages[state.messages.length - 1]?.text;

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#0b0716]">
      <PracticeHeader title="Box Chevy" heroChips={me?.chips ?? 0} onReset={resetStacks} />
      <main className="relative flex-1">
        <BoxChevyTable
          state={state}
          myId={myId}
          selectedCardIndices={Array.from(selectedCards)}
          onCardClick={handleCardClick}
          isDrawPhase={isDrawPhase}
          hydrationEpoch={0}
          heroDrawTx={heroDrawTx}
        />
        {lastMessage && <p className="mt-1 text-center text-[11px] text-white/55" aria-live="polite">{lastMessage}</p>}
        {actionError && <p role="alert" className="mt-1 text-center text-xs text-rose-300">{actionError}</p>}
      </main>
      {phase !== "SHOWDOWN" && !heroBusted && (
        <BoxChevyActionBar
          phase={phase}
          isMyTurn={isMyTurn}
          pot={state.pot}
          currentBet={state.currentBet ?? 0}
          heroChips={me?.chips ?? 0}
          heroBet={me?.bet ?? 0}
          raisesThisRound={state.raisesThisRound ?? 0}
          selectedCards={selectedCards}
          maxSelect={maxSelect}
          communityCards={state.communityCards ?? []}
          heroCards={(me?.cards ?? []).map(c => ({ ...c, isHidden: false }))}
          humanCount={1}
          activeCount={state.players.filter(p => p.presence === "bot" || p.presence === "human").length}
          openSeatsCount={0}
          isClubTable={false}
          botsEnabled
          declaration={me?.declaration ?? null}
          myHasActed={!!me?.declaration}
          heroStatus={me?.status ?? "active"}
          heroFoldReason={me?.foldReason ?? null}
          onFold={() => act("fold")}
          onCheck={() => act("check")}
          onCall={() => act("call")}
          onRaise={amt => act("raise", amt)}
          onDraw={() => draw(Array.from(selectedCards).sort((a, b) => a - b))}
          onStandPat={() => draw([])}
          onDeclare={d => act("declare", d)}
          onAnte={() => act("ante")}
          onDeal={() => act("start")}
          onRebuy={resetStacks}
          actionLocked={actionLocked}
        />
      )}
      <PracticeHandEnd showdown={phase === "SHOWDOWN"} busted={heroBusted} onNextHand={() => handleAction("restart")} onReset={resetStacks} />
      <p className="pb-3 text-center text-[11px] text-white/40">Practice hands are played on this device against bots. Nothing here counts toward chips, Stripes, XP, missions, championships or mastery.</p>
    </div>
  );
}

export default function PracticeBoxChevyPage() {
  return (
    <PracticeAgeGate title="Box Chevy">
      <PracticeBoxChevyTable />
    </PracticeAgeGate>
  );
}
