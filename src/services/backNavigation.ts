import { useEffect, useRef } from 'react';
import { ActiveTab } from '../types';

export const BACK_PRIORITY = {
  SUBVIEW: 20,
  DRAWER: 50,
  MODAL: 60,
  PICKER: 80,
  TOP_DIALOG: 100,
} as const;

export interface BackHandlerEntry {
  id: string;
  priority: number;
  seq: number;
  onBack: () => void;
}

class BackNavigationCoordinator {
  private handlers: BackHandlerEntry[] = [];
  private seqCounter = 0;

  register(id: string, priority: number, onBack: () => void): () => void {
    const seq = ++this.seqCounter;
    // Remove existing entry with exact same id if re-registered before cleanup
    this.handlers = this.handlers.filter((h) => h.id !== id);
    this.handlers.push({ id, priority, seq, onBack });
    this.sortHandlers();

    return () => {
      this.handlers = this.handlers.filter((h) => !(h.id === id && h.seq === seq));
    };
  }

  private sortHandlers() {
    this.handlers.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.seq - a.seq;
    });
  }

  dispatchTop(): boolean {
    if (this.handlers.length === 0) return false;
    this.sortHandlers();
    const top = this.handlers[0];
    if (!top) return false;
    top.onBack();
    return true;
  }

  hasHandlers(): boolean {
    return this.handlers.length > 0;
  }

  getActiveCount(): number {
    return this.handlers.length;
  }

  getStackSnapshot(): Array<{ id: string; priority: number; seq: number }> {
    this.sortHandlers();
    return this.handlers.map(({ id, priority, seq }) => ({ id, priority, seq }));
  }

  clearAllForTests(): void {
    this.handlers = [];
    this.seqCounter = 0;
  }
}

export const backNavigation = new BackNavigationCoordinator();

/**
 * React hook for registering any modal, picker, drawer, or sub-view with the
 * LIFO hardware/UI back navigation coordinator while `isActive` is true.
 */
export function useBackHandler(
  id: string,
  isActive: boolean,
  onBack: () => void,
  priority: number = BACK_PRIORITY.MODAL
): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!isActive) return;
    return backNavigation.register(id, priority, () => {
      onBackRef.current();
    });
  }, [id, isActive, priority]);
}

/**
 * Computes the next section navigation stack without accumulating infinite
 * cross-tab history when switching via top-level menus/tabs.
 *
 * - Selecting `'dashboard'` always resets the stack to `['dashboard']`.
 * - Selecting a top-level section directly (`preserveParent = false`) sets
 *   `['dashboard', nextTab]` so back from any section returns cleanly to `'dashboard'`.
 * - Navigating contextually from inside a section (`preserveParent = true`, e.g.
 *   Valuation -> Partners) keeps `[...dedupedStack, nextTab]` capped around `'dashboard'` root.
 */
export function pushSectionTab(
  currentStack: ActiveTab[],
  nextTab: ActiveTab,
  preserveParent: boolean = false
): ActiveTab[] {
  const normalizedCurrent: ActiveTab[] =
    currentStack.length > 0 && currentStack[0] === 'dashboard'
      ? currentStack
      : ['dashboard', ...currentStack.filter((t) => t !== 'dashboard')];

  const activeTab = normalizedCurrent[normalizedCurrent.length - 1];
  if (activeTab === nextTab) {
    return normalizedCurrent;
  }

  if (nextTab === 'dashboard') {
    return ['dashboard'];
  }

  if (!preserveParent) {
    return ['dashboard', nextTab];
  }

  const withoutDuplicate = normalizedCurrent.filter((t) => t !== nextTab);
  return [...withoutDuplicate, nextTab];
}

/**
 * Pops one level of section history if above `'dashboard'`, otherwise returns `['dashboard']`.
 */
export function popSectionTab(currentStack: ActiveTab[]): {
  nextStack: ActiveTab[];
  didPop: boolean;
} {
  if (currentStack.length <= 1) {
    return { nextStack: ['dashboard'], didPop: false };
  }
  return {
    nextStack: currentStack.slice(0, -1),
    didPop: true,
  };
}
