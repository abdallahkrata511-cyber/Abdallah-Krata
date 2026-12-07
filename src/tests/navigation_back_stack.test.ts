import {
  backNavigation,
  BACK_PRIORITY,
  popSectionTab,
  pushSectionTab,
} from '../services/backNavigation';
import { ActiveTab } from '../types';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message}`);
}

async function runNavigationBackStackTests(): Promise<void> {
  console.log('\n================================================================');
  console.log('🧪 LIFO BACK NAVIGATION & SECTION STACK TEST SUITE');
  console.log('================================================================\n');

  // 1. Strict LIFO & Priority Order (TOP_DIALOG > PICKER > MODAL > DRAWER > SUBVIEW)
  backNavigation.clearAllForTests();
  const closed: string[] = [];

  const unsubSub = backNavigation.register('subview', BACK_PRIORITY.SUBVIEW, () => {
    closed.push('subview');
    unsubSub();
  });
  const unsubDrawer = backNavigation.register('drawer', BACK_PRIORITY.DRAWER, () => {
    closed.push('drawer');
    unsubDrawer();
  });
  const unsubModal1 = backNavigation.register('modal-1', BACK_PRIORITY.MODAL, () => {
    closed.push('modal-1');
    unsubModal1();
  });
  const unsubModal2 = backNavigation.register('modal-2', BACK_PRIORITY.MODAL, () => {
    closed.push('modal-2');
    unsubModal2();
  });
  const unsubPicker = backNavigation.register('picker', BACK_PRIORITY.PICKER, () => {
    closed.push('picker');
    unsubPicker();
  });
  const unsubTop = backNavigation.register('top-dialog', BACK_PRIORITY.TOP_DIALOG, () => {
    closed.push('top-dialog');
    unsubTop();
  });

  assert(backNavigation.getActiveCount() === 6, 'All 6 overlays registered simultaneously');

  while (backNavigation.hasHandlers()) {
    backNavigation.dispatchTop();
  }

  assert(
    JSON.stringify(closed) === JSON.stringify(['top-dialog', 'picker', 'modal-2', 'modal-1', 'drawer', 'subview']),
    `Strict LIFO & priority unwind order matched: ${closed.join(' -> ')}`
  );
  assert(backNavigation.dispatchTop() === false, 'Empty coordinator returns false so section back can run');

  // 2. Top-level section switching never accumulates cross-tab history pileup
  let stack: ActiveTab[] = ['dashboard'];
  stack = pushSectionTab(stack, 'sales', false);
  assert(JSON.stringify(stack) === JSON.stringify(['dashboard', 'sales']), 'Dashboard -> Sales stack');

  stack = pushSectionTab(stack, 'products', false);
  assert(JSON.stringify(stack) === JSON.stringify(['dashboard', 'products']), 'Switching top-level tab replaces instead of piling cross-tab history');

  stack = pushSectionTab(stack, 'financial_valuation', false);
  // Contextual navigation inside Financial Valuation -> Partners preserves parent
  stack = pushSectionTab(stack, 'partners', true);
  assert(
    JSON.stringify(stack) === JSON.stringify(['dashboard', 'financial_valuation', 'partners']),
    'Contextual child navigation preserves section parent (financial_valuation -> partners)'
  );

  // Back 1: Partners -> Financial Valuation
  let pop = popSectionTab(stack);
  stack = pop.nextStack;
  assert(pop.didPop && stack[stack.length - 1] === 'financial_valuation', 'Back 1 returns from Partners to Financial Valuation');

  // Back 2: Financial Valuation -> Dashboard
  pop = popSectionTab(stack);
  stack = pop.nextStack;
  assert(pop.didPop && stack[stack.length - 1] === 'dashboard', 'Back 2 returns to Dashboard root');

  // Back 3: Root Dashboard -> does not pop (signals minimize/exit)
  pop = popSectionTab(stack);
  assert(!pop.didPop && pop.nextStack[0] === 'dashboard', 'Back on Dashboard root returns didPop = false');

  // Direct return to dashboard always resets stack cleanly
  stack = pushSectionTab(['dashboard', 'financial_valuation', 'partners'], 'dashboard', true);
  assert(JSON.stringify(stack) === JSON.stringify(['dashboard']), 'Navigating to dashboard resets stack to root');

  console.log('\n🎉 All LIFO Back Navigation & Section Stack tests passed!\n');
}

runNavigationBackStackTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
