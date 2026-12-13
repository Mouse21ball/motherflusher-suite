// React binding for PracticeTable: the same { state, handleAction, myId }
// shape the live pages get from useServerMode, so practice can render the
// real table components. Client-local; no network (D-01).

import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameState } from '@shared/gameTypes';
import type { ModeRules } from '@shared/engine/modeRules';
import { PRACTICE_HERO, PracticeTable } from './practiceTable';

export function usePracticeTable(rules: ModeRules) {
  const tableRef = useRef<PracticeTable | null>(null);
  const [state, setState] = useState<GameState>(() => {
    const t = new PracticeTable(rules, undefined, s => setState(s));
    tableRef.current = t;
    return t.view();
  });
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => () => tableRef.current?.dispose(), []);

  const handleAction = useCallback((action: string, payload?: unknown) => {
    const error = tableRef.current?.act(action, payload);
    setActionError(error ?? null);
  }, []);

  const resetStacks = useCallback(() => {
    setActionError(null);
    tableRef.current?.resetStacks();
  }, []);

  // Same rule as the live pages' bust check: no chips and no longer in the hand.
  const hero = state.players.find(p => p.id === PRACTICE_HERO);
  const heroBusted = !!hero && hero.chips <= 0 && hero.status !== 'active';

  return { state, handleAction, myId: PRACTICE_HERO, actionError, resetStacks, heroBusted };
}
