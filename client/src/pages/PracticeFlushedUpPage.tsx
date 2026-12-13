import { useCallback, useEffect, useRef, useState } from "react";
import { FlushedUpTable } from "@/components/flushedUp/FlushedUpTable";
import { FlushedUpActionBar } from "@/components/flushedUp/FlushedUpActionBar";
import { PracticeAgeGate, PracticeHandEnd, PracticeHeader } from "@/components/practice/PracticeShell";
import { usePracticeTable } from "@/lib/practice/usePracticeTable";
import { FlushedUpRules } from "@shared/engine/modeRules";

// Flushed Up practice (wave 5, D-01): the live table and action bar, driven
// locally by the server's own rules. Bots only, practice chips, no network,
// no XP, currency, missions, championship or mastery credit.

function getDrawLimit(phase: string): number {
  if (phase === "DRAW_1") return 3;
  if (phase === "DRAW_2") return 2;
  if (phase === "DRAW_3") return 1;
  return 0;
}

function PracticeFlushedUpTable() {
  const { state, handleAction, myId, actionError, resetStacks, heroBusted } = usePracticeTable(FlushedUpRules);
  const me = state.players.find(p => p.id === myId);
  const isDrawPhase = state.phase === "DRAW_1" || state.phase === "DRAW_2" || state.phase === "DRAW_3";
  const drawLimit = getDrawLimit(state.phase);

  const [selectedCardIndices, setSelectedCardIndices] = useState<number[]>([]);
  useEffect(() => { setSelectedCardIndices([]); }, [state.phase]);
  const handleCardClick = useCallback((index: number) => {
    if (!isDrawPhase) return;
    setSelectedCardIndices(prev => {
      if (prev.includes(index)) return prev.filter(i => i !== index);
      if (prev.length < drawLimit) return [...prev, index];
      return prev;
    });
  }, [isDrawPhase, drawLimit]);

  const [locked, setLocked] = useState(false);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (lockTimer.current) clearTimeout(lockTimer.current); }, []);
  const lockBriefly = () => {
    setLocked(true);
    if (lockTimer.current) clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => setLocked(false), 280);
  };

  const onAction = useCallback((action: string, amount?: number | unknown) => {
    if (action === "draw") {
      handleAction("draw", selectedCardIndices);
      setSelectedCardIndices([]);
    } else {
      handleAction(action, amount);
    }
    if (!["restart", "ante"].includes(action)) lockBriefly();
  }, [handleAction, selectedCardIndices]);

  const onStay = useCallback(() => {
    setSelectedCardIndices([]);
    handleAction("draw", []);
    lockBriefly();
  }, [handleAction]);

  const activeCount = state.players.filter(p => p.presence === "bot" || p.presence === "human").length;
  const lastMessage = state.messages[state.messages.length - 1]?.text;

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#0b0716]">
      <PracticeHeader title="Flushed Up" heroChips={me?.chips ?? 0} onReset={resetStacks} />
      <main className="relative flex-1">
        <FlushedUpTable
          state={state}
          myId={myId}
          selectedCardIndices={selectedCardIndices}
          onCardClick={handleCardClick}
          isDrawPhase={isDrawPhase}
        />
        {lastMessage && <p className="mt-1 text-center text-[11px] text-white/55" aria-live="polite">{lastMessage}</p>}
        {actionError && <p role="alert" className="mt-1 text-center text-xs text-rose-300">{actionError}</p>}
      </main>
      {state.phase !== "SHOWDOWN" && !heroBusted && (
        <div className="shrink-0 border-t border-violet-500/20 bg-[#05020fbf] backdrop-blur">
          <FlushedUpActionBar
            phase={state.phase}
            isDrawPhase={isDrawPhase}
            selectedCount={selectedCardIndices.length}
            drawLimit={drawLimit}
            isMyTurn={state.activePlayerId === myId || state.phase === "WAITING"}
            chips={me?.chips ?? 0}
            currentBet={state.currentBet}
            myBet={me?.bet ?? 0}
            pot={state.pot}
            minBet={state.minBet ?? 50}
            ante={25}
            humanCount={1}
            openSeatsCount={0}
            activeCount={activeCount}
            isClubTable={false}
            botsEnabled
            locked={locked}
            onStay={onStay}
            onDraw={() => onAction("draw")}
            onAction={onAction}
            onRebuy={resetStacks}
          />
        </div>
      )}
      <PracticeHandEnd showdown={state.phase === "SHOWDOWN"} busted={heroBusted} onNextHand={() => handleAction("restart")} onReset={resetStacks} />
      <p className="pb-3 text-center text-[11px] text-white/40">Practice hands are played on this device against bots. Nothing here counts toward chips, Stripes, XP, missions, championships or mastery.</p>
    </div>
  );
}

export default function PracticeFlushedUpPage() {
  return (
    <PracticeAgeGate title="Flushed Up">
      <PracticeFlushedUpTable />
    </PracticeAgeGate>
  );
}
