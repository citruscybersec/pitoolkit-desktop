// When the shell shows the guide: decided once the records are open, and
// again whenever Settings marks the guide as open ("Run the set-up guide
// again"). Reading never fails out loud: if anything cannot be read, the
// guide stays away, because an install in use must never see it uninvited.

import { useCallback, useEffect, useRef, useState } from 'react';

import { isPreview } from '../../lib/env';
import { describeUnknownError, log } from '../../lib/log';
import { FIRST_START, subscribeToSettingChanges } from '../../lib/settings';
import { decideFirstStart, GUIDE_OPEN } from './logic';
import { hasRecords, readBusinessName, readGuideState, rememberGuideState } from './repo';

/** Preview only: `?firststart=1` shows the guide whatever the records hold, for looking at it. */
export function previewAsksForGuide(): boolean {
  if (!isPreview || typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('firststart') === '1';
}

/** Whether the guide shows now. Stores what the rule says to remember. Never rejects; resolves false on any failure. */
export async function loadFirstStart(forced = previewAsksForGuide()): Promise<boolean> {
  try {
    const stored = await readGuideState();
    // Only an undecided install needs its records looked at.
    const undecided = !forced && (stored ?? '').trim() === '';
    const decision = decideFirstStart({
      stored,
      forced,
      hasRecords: undecided ? await hasRecords() : false,
      businessName: undecided ? await readBusinessName() : null,
    });
    if (decision.remember !== null) await rememberGuideState(decision.remember);
    if (decision.reason === 'in-use') log.info('Set-up guide not needed: the records are already in use');
    if (decision.show) log.info('Set-up guide started', { reason: decision.reason });
    return decision.show;
  } catch (error) {
    log.warn('Could not tell whether to show the set-up guide; not showing it', { error: describeUnknownError(error) });
    return false;
  }
}

export type GateState = 'deciding' | 'showing' | 'closed';

export interface FirstStartGate {
  state: GateState;
  /** True once the guide has been decided against, finished or skipped: what waits for it may start. */
  settled: boolean;
  /** The guide was finished or skipped. */
  close: () => void;
}

/** For the shell. `recordsOpen`: the records database has opened. */
export function useFirstStartGate(recordsOpen: boolean): FirstStartGate {
  const [state, setState] = useState<GateState>('deciding');
  const [settled, setSettled] = useState(false);
  const current = useRef(state);
  current.current = state;

  useEffect(() => {
    if (!recordsOpen) return undefined;
    let cancelled = false;
    void loadFirstStart().then((show) => {
      if (cancelled) return;
      setState(show ? 'showing' : 'closed');
      if (!show) setSettled(true);
    });
    return () => {
      cancelled = true;
    };
  }, [recordsOpen]);

  // Settings › About marks the guide as open to run it again.
  useEffect(
    () =>
      subscribeToSettingChanges((key) => {
        if (key !== FIRST_START) return;
        void readGuideState()
          .then((value) => {
            // While deciding, the decision itself is what marks a new install open.
            if (value !== GUIDE_OPEN || current.current !== 'closed') return;
            log.info('Set-up guide started', { reason: 'asked-again' });
            setState('showing');
          })
          .catch(() => {
            // Could not be read: the guide stays away (the database layer logged it).
          });
      }),
    [],
  );

  const close = useCallback(() => {
    setState('closed');
    setSettled(true);
  }, []);

  return { state, settled, close };
}
