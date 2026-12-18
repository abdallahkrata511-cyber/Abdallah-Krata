import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { App as CapApp } from '@capacitor/app';
import {
  Product,
  Invoice,
  PurchaseInvoice,
  Customer,
  CustomerPayment,
  Supplier,
  SupplierTransaction,
  Expense,
  AppSettings,
  ActiveTab,
} from './types';
import { LocalDatabase } from './services/db';
import {
  backNavigation,
  popSectionTab,
  pushSectionTab,
} from './services/backNavigation';
import { LicensingService, LicenseState } from './services/licensing';
import { BottomNavigation } from './components/layout/BottomNavigation';

// Code-split heavy section views & modals cleanly for instant startup & light memory footprint
const DashboardView = lazy(() =>
  import('./components/dashboard/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const CashBoxView = lazy(() =>
  import('./components/cashbox/CashBoxView').then((m) => ({ default: m.CashBoxView }))
);
const ProductsView = lazy(() =>
  import('./components/products/ProductsView').then((m) => ({ default: m.ProductsView }))
);
const PurchasesView = lazy(() =>
  import('./components/purchases/PurchasesView').then((m) => ({ default: m.PurchasesView }))
);
const SalesView = lazy(() =>
  import('./components/sales/SalesView').then((m) => ({ default: m.SalesView }))
);
const CustomersView = lazy(() =>
  import('./components/customers/CustomersView').then((m) => ({ default: m.CustomersView }))
);
const SuppliersView = lazy(() =>
  import('./components/suppliers/SuppliersView').then((m) => ({ default: m.SuppliersView }))
);
const ExpensesView = lazy(() =>
  import('./components/expenses/ExpensesView').then((m) => ({ default: m.ExpensesView }))
);
const PartnersView = lazy(() =>
  import('./components/partners/PartnersView').then((m) => ({ default: m.PartnersView }))
);
const UsdExchangeView = lazy(() =>
  import('./components/cashbox/UsdExchangeView').then((m) => ({ default: m.UsdExchangeView }))
);
const ProfitsView = lazy(() =>
  import('./components/profits/ProfitsView').then((m) => ({ default: m.ProfitsView }))
);
const OtherDebtsView = lazy(() =>
  import('./components/debts/OtherDebtsView').then((m) => ({ default: m.OtherDebtsView }))
);
const PersonalDebtsView = lazy(() =>
  import('./components/debts/PersonalDebtsView').then((m) => ({ default: m.PersonalDebtsView }))
);
const FinancialValuationView = lazy(() =>
  import('./components/valuation/FinancialValuationView').then((m) => ({
    default: m.FinancialValuationView,
  }))
);
const ReportsView = lazy(() =>
  import('./components/reports/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const ReturnsExchangesView = lazy(() =>
  import('./components/returns/ReturnsExchangesView').then((m) => ({
    default: m.ReturnsExchangesView,
  }))
);
const SettingsModal = lazy(() =>
  import('./components/settings/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const ActivationScreen = lazy(() =>
  import('./components/licensing/ActivationScreen').then((m) => ({ default: m.ActivationScreen }))
);
const AlSadiqActivatorView = lazy(() =>
  import('./components/licensing/AlSadiqActivatorView').then((m) => ({
    default: m.AlSadiqActivatorView,
  }))
);

const ViewLoadingFallback: React.FC = () => (
  <div className="space-y-4 animate-pulse py-4" aria-busy="true">
    <div className="h-24 rounded-3xl bg-slate-200/70 dark:bg-slate-800/40 border border-cyan-500/10" />
    <div className="grid grid-cols-2 gap-3">
      <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/35" />
      <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/35" />
    </div>
    <div className="h-44 rounded-3xl bg-slate-200/70 dark:bg-slate-800/30" />
  </div>
);

function detectActivatorRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const search = new URLSearchParams(window.location.search);
  return (
    search.get('mode') === 'activator' ||
    window.location.hash === '#activator' ||
    window.location.hash.startsWith('#activator?')
  );
}

export default function App() {
  const [isActivatorMode, setIsActivatorMode] = useState<boolean>(() => detectActivatorRoute());

  // Section-based Navigation Stack for true Android Back Button behavior
  const [navStack, setNavStack] = useState<ActiveTab[]>(['dashboard']);
  const navStackRef = useRef<ActiveTab[]>(navStack);
  navStackRef.current = navStack;
  const currentTab = navStack[navStack.length - 1] || 'dashboard';

  // Core Data States
  const [products, setProducts] = useState<Product[]>(() => LocalDatabase.getProducts());
  const [invoices, setInvoices] = useState<Invoice[]>(() => LocalDatabase.getInvoices());
  const [purchaseInvoices, setPurchaseInvoices] = useState<PurchaseInvoice[]>(() =>
    LocalDatabase.getPurchaseInvoices()
  );
  const [customers, setCustomers] = useState<Customer[]>(() => LocalDatabase.getCustomers());
  const [customerPayments, setCustomerPayments] = useState<CustomerPayment[]>(() =>
    LocalDatabase.getCustomerPayments()
  );
  const [suppliers, setSuppliers] = useState<Supplier[]>(() => LocalDatabase.getSuppliers());
  const [supplierTransactions, setSupplierTransactions] = useState<SupplierTransaction[]>(() =>
    LocalDatabase.getSupplierTransactions()
  );
  const [expenses, setExpenses] = useState<Expense[]>(() => LocalDatabase.getExpenses());
  const [settings, setSettings] = useState<AppSettings>(() => LocalDatabase.getSettings());

  // Commercial Trial & Licensing Guard State
  const [licenseState, setLicenseState] = useState<LicenseState | null>(null);
  const [isActivationModalOpen, setIsActivationModalOpen] = useState(false);

  // Modal states
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Quick Action triggers
  const [quickActionModal, setQuickActionModal] = useState<string | null>(null);
  const quickActionRef = useRef<string | null>(quickActionModal);
  quickActionRef.current = quickActionModal;

  useEffect(() => {
    const syncRoute = () => setIsActivatorMode(detectActivatorRoute());
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
    };
  }, []);

  const refreshLicenseGuard = useCallback(async () => {
    const current = await LicensingService.getLicenseState();
    setLicenseState(current);
    // Optional non-blocking online refresh if API URL configured & device online
    LicensingService.refreshLicenseOnlineNonBlocking().then((updated) => {
      if (updated) {
        setLicenseState(updated);
      }
    });
  }, []);

  useEffect(() => {
    if (isActivatorMode) return;
    refreshLicenseGuard();

    const onWindowFocus = () => {
      refreshLicenseGuard();
    };
    const onWindowOnline = () => {
      refreshLicenseGuard();
    };
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('online', onWindowOnline);

    let appStateHandle: { remove?: () => void } | null = null;
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        refreshLicenseGuard();
      }
    })
      .then((h) => {
        appStateHandle = h;
      })
      .catch(() => {
        // Web browser environment
      });

    return () => {
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('online', onWindowOnline);
      if (appStateHandle?.remove) {
        appStateHandle.remove();
      }
    };
  }, [isActivatorMode, refreshLicenseGuard]);

  // Navigate to tab cleanly without accumulating stale cross-tab history
  const navigateToTab = useCallback((nextTab: ActiveTab, preserveParent: boolean = false) => {
    setQuickActionModal(null);
    setNavStack((prevStack) => {
      const nextStack = pushSectionTab(prevStack, nextTab, preserveParent);
      if (nextStack !== prevStack && typeof window !== 'undefined' && window.history?.pushState) {
        if (nextStack.length > 1) {
          window.history.pushState({ appGuard: true, tab: nextTab }, '', `#${nextTab}`);
        } else {
          window.history.replaceState({ appRoot: true, tab: 'dashboard' }, '', '#dashboard');
        }
      }
      return nextStack;
    });
  }, []);

  // Unified LIFO back step: top modal/picker/drawer/subview -> section back -> root exit/minimize
  const performBackStep = useCallback((fromPopState: boolean = false) => {
    if (backNavigation.dispatchTop()) {
      if (fromPopState && typeof window !== 'undefined' && window.history?.pushState) {
        if (backNavigation.hasHandlers() || navStackRef.current.length > 1) {
          window.history.pushState({ appGuard: true }, '', window.location.hash || '#dashboard');
        }
      }
      return true;
    }

    if (quickActionRef.current) {
      setQuickActionModal(null);
      if (
        fromPopState &&
        typeof window !== 'undefined' &&
        window.history?.pushState &&
        navStackRef.current.length > 1
      ) {
        window.history.pushState({ appGuard: true }, '', window.location.hash || '#dashboard');
      }
      return true;
    }

    const { nextStack, didPop } = popSectionTab(navStackRef.current);
    if (didPop) {
      setNavStack(nextStack);
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        const targetTab = nextStack[nextStack.length - 1] || 'dashboard';
        if (fromPopState && nextStack.length > 1 && window.history.pushState) {
          window.history.pushState({ appGuard: true, tab: targetTab }, '', `#${targetTab}`);
        } else {
          window.history.replaceState(
            { appRoot: targetTab === 'dashboard', tab: targetTab },
            '',
            `#${targetTab}`
          );
        }
      }
      return true;
    }

    return false;
  }, []);

  // Single global setup for Hardware Back Button, Escape key, and Browser popstate
  useEffect(() => {
    if (isActivatorMode) return;
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({ appRoot: true, tab: 'dashboard' }, '', '#dashboard');
    }

    const handlePopState = () => {
      performBackStep(true);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (backNavigation.dispatchTop()) {
          e.preventDefault();
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('keydown', handleKeyDown);

    let capBackHandle: { remove?: () => void } | null = null;
    const registerCapacitorBack = async () => {
      try {
        capBackHandle = await CapApp.addListener('backButton', () => {
          const handled = performBackStep(false);
          if (!handled) {
            CapApp.minimizeApp();
          }
        });
      } catch {
        // Not running inside native mobile container
      }
    };
    registerCapacitorBack();

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeyDown);
      if (capBackHandle && capBackHandle.remove) {
        capBackHandle.remove();
      }
    };
  }, [isActivatorMode, performBackStep]);

  // Reload all state from LocalDatabase
  const reloadData = useCallback(() => {
    setProducts(LocalDatabase.getProducts());
    setInvoices(LocalDatabase.getInvoices());
    setPurchaseInvoices(LocalDatabase.getPurchaseInvoices());
    setCustomers(LocalDatabase.getCustomers());
    setCustomerPayments(LocalDatabase.getCustomerPayments());
    setSuppliers(LocalDatabase.getSuppliers());
    setSupplierTransactions(LocalDatabase.getSupplierTransactions());
    setExpenses(LocalDatabase.getExpenses());
    setSettings(LocalDatabase.getSettings());
  }, []);

  useEffect(() => {
    reloadData();
  }, [reloadData]);

  // Dark / Day Mode side effect listener (Defaults to Dark Glassmorphism unless explicitly 'light')
  useEffect(() => {
    const isDark = settings.themeMode !== 'light';
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [settings.themeMode]);

  // Product actions
  const handleAddProduct = (p: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>) => {
    LocalDatabase.addProduct(p);
    reloadData();
  };

  const handleUpdateProduct = (p: Product) => {
    LocalDatabase.updateProduct(p);
    reloadData();
  };

  const handleDeleteProduct = (productId: string) => {
    LocalDatabase.deleteProduct(productId);
    reloadData();
  };

  const handleUpdateStock = (productId: string, newTotalPieces: number) => {
    LocalDatabase.updateProductStock(productId, newTotalPieces);
    reloadData();
  };

  // Purchase Invoice actions (verified atomic SQLite persistence)
  const handleCreatePurchaseInvoice = async (
    inv: Omit<PurchaseInvoice, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<PurchaseInvoice> => {
    try {
      const created = await LocalDatabase.createPurchaseInvoiceVerified(inv);
      reloadData();
      return created;
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleUpdatePurchaseInvoice = async (inv: PurchaseInvoice): Promise<void> => {
    try {
      await LocalDatabase.updatePurchaseInvoiceVerified(inv);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleDeletePurchaseInvoice = async (id: string): Promise<void> => {
    try {
      await LocalDatabase.deletePurchaseInvoiceVerified(id);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  // Invoice actions (verified atomic SQLite persistence)
  const handleCreateInvoice = async (
    inv: Omit<Invoice, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<Invoice> => {
    try {
      const created = await LocalDatabase.createInvoiceVerified(inv);
      reloadData();
      return created;
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleUpdateInvoice = async (inv: Invoice): Promise<void> => {
    try {
      await LocalDatabase.updateInvoiceVerified(inv);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleDeleteInvoice = async (invoiceId: string): Promise<void> => {
    try {
      await LocalDatabase.deleteInvoiceVerified(invoiceId);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  // Customer actions
  const handleAddCustomer = (c: Omit<Customer, 'id' | 'createdAt'>) => {
    LocalDatabase.addCustomer(c);
    reloadData();
  };

  const handleUpdateCustomer = (c: Customer) => {
    LocalDatabase.updateCustomer(c);
    reloadData();
  };

  const handleDeleteCustomer = (customerId: string) => {
    const res = LocalDatabase.deleteCustomer(customerId);
    if (res.success) {
      reloadData();
    }
    return res;
  };

  const handleAddCustomerPayment = (p: Omit<CustomerPayment, 'id' | 'createdAt'>) => {
    LocalDatabase.addCustomerPayment(p);
    reloadData();
  };

  const handleDeleteCustomerPayment = (paymentId: string) => {
    LocalDatabase.deleteCustomerPayment(paymentId);
    reloadData();
  };

  const getCustomerBalance = (customerId: string) => {
    return LocalDatabase.getCustomerBalance(customerId);
  };

  // Supplier actions (verified atomic SQLite persistence)
  const handleAddSupplier = async (s: Omit<Supplier, 'id' | 'createdAt'>): Promise<void> => {
    try {
      await LocalDatabase.addSupplierVerified(s);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleUpdateSupplier = async (s: Supplier): Promise<void> => {
    try {
      await LocalDatabase.updateSupplierVerified(s);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleDeleteSupplier = async (supplierId: string): Promise<void> => {
    try {
      await LocalDatabase.deleteSupplierVerified(supplierId);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleAddSupplierTransaction = async (
    tx: Omit<SupplierTransaction, 'id' | 'createdAt'>
  ): Promise<void> => {
    try {
      await LocalDatabase.addSupplierTransactionVerified(tx);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleAddSupplierDualPayment = async (params: {
    supplierId: string;
    supplierName: string;
    amountSYP: number;
    amountUSD: number;
    date?: string;
    paymentMethod?: string;
    exchangeRate?: number;
    notes?: string;
  }): Promise<void> => {
    try {
      await LocalDatabase.addSupplierDualPaymentVerified(params);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleAddSupplierCurrencySettlement = async (params: {
    supplierId: string;
    supplierName: string;
    fromCurrency: 'SYP' | 'USD';
    fromAmount: number;
    exchangeRate: number;
    date?: string;
    notes?: string;
  }): Promise<void> => {
    try {
      await LocalDatabase.addSupplierCurrencySettlementVerified(params);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleDeleteSupplierTransaction = async (txId: string): Promise<void> => {
    try {
      await LocalDatabase.deleteSupplierTransactionsByIdsVerified([txId]);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleDeleteSupplierTransactions = async (txIds: string[]): Promise<void> => {
    try {
      await LocalDatabase.deleteSupplierTransactionsByIdsVerified(txIds);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const handleUpdateSupplierTransaction = async (tx: SupplierTransaction): Promise<void> => {
    try {
      await LocalDatabase.updateSupplierTransactionVerified(tx);
      reloadData();
    } catch (err) {
      reloadData();
      throw err;
    }
  };

  const getSupplierBalance = (supplierId: string) => {
    return LocalDatabase.getSupplierBalance(supplierId);
  };

  // Expense actions
  const handleAddExpense = (e: Omit<Expense, 'id' | 'createdAt'>) => {
    LocalDatabase.addExpense(e);
    reloadData();
  };

  const handleSettleExpense = (expenseId: string) => {
    LocalDatabase.settleAccruedExpense(expenseId);
    reloadData();
  };

  const handleDeleteExpense = (expenseId: string) => {
    LocalDatabase.deleteExpense(expenseId);
    reloadData();
  };

  // Settings
  const handleSaveSettings = (newSettings: AppSettings) => {
    LocalDatabase.saveSettings(newSettings);
    setSettings(newSettings);
  };

  // Navigation from dashboard or in-section contextual shortcuts
  const handleNavigate = (tab: ActiveTab, action?: string) => {
    const isContextualChild = navStackRef.current[navStackRef.current.length - 1] !== 'dashboard';
    navigateToTab(tab, isContextualChild);
    if (action) {
      setQuickActionModal(action);
    }
  };

  // Dedicated route for "مُفعِّل الصادق" (?mode=activator or #activator)
  if (isActivatorMode) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#060B16]" />}>
        <AlSadiqActivatorView
          onExit={() => {
            if (typeof window !== 'undefined') {
              const url = new URL(window.location.href);
              url.searchParams.delete('mode');
              url.hash = '#dashboard';
              window.history.replaceState({}, '', url.toString());
            }
            setIsActivatorMode(false);
          }}
        />
      </Suspense>
    );
  }

  // Wait for LicenseGuard initial check
  if (!licenseState) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-[#060B16] text-slate-200 flex items-center justify-center font-display"
      >
        <div className="text-center space-y-2">
          <div className="w-10 h-10 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin mx-auto" />
          <div className="text-xs font-bold text-cyan-300">جاري تشغيل نظام الصادق...</div>
        </div>
      </div>
    );
  }

  // Expired or clock-tampered trial lock screen (preserves full backup export & accounting DB)
  if (licenseState.isBlocked) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#060B16]" />}>
        <ActivationScreen
          licenseState={licenseState}
          settings={settings}
          allowDismiss={false}
          onActivated={(nextState) => setLicenseState(nextState)}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060B16] text-slate-900 dark:text-slate-100 flex flex-col antialiased selection:bg-cyan-500/30 selection:text-cyan-200 font-display transition-colors duration-150">
      {/* Main Content Area — Instant view rendering with React.lazy code-splitting */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 pt-4 pb-24">
        <Suspense fallback={<ViewLoadingFallback />}>
          {currentTab === 'dashboard' && (
            <DashboardView
              products={products}
              invoices={invoices}
              customers={customers}
              suppliers={suppliers}
              expenses={expenses}
              settings={settings}
              onNavigate={handleNavigate}
              onDataReload={reloadData}
              onOpenSettings={() => setIsSettingsOpen(true)}
              getCustomerBalance={getCustomerBalance}
              getSupplierBalance={getSupplierBalance}
            />
          )}

          {currentTab === 'profits' && (
            <ProfitsView
              invoices={invoices}
              expenses={expenses}
              settings={settings}
              products={products}
            />
          )}

          {currentTab === 'cashbox' && (
            <CashBoxView
              settings={settings}
              onUpdateSettings={handleSaveSettings}
              onRefreshData={reloadData}
            />
          )}

          {currentTab === 'usd_exchange' && (
            <UsdExchangeView
              settings={settings}
              onUpdateSettings={handleSaveSettings}
              onRefreshData={reloadData}
            />
          )}

          {currentTab === 'partners' && (
            <PartnersView
              settings={settings}
              products={products}
              onUpdateSettings={handleSaveSettings}
              onRefreshData={reloadData}
              onOpenSettings={() => setIsSettingsOpen(true)}
              onNavigateBack={() => navigateToTab('dashboard')}
            />
          )}

          {currentTab === 'products' && (
            <ProductsView
              products={products}
              settings={settings}
              onAddProduct={handleAddProduct}
              onUpdateProduct={handleUpdateProduct}
              onDeleteProduct={handleDeleteProduct}
              onUpdateStock={handleUpdateStock}
              isAddModalOpenInitially={quickActionModal === 'add-product'}
              onCloseInitialModal={() => setQuickActionModal(null)}
            />
          )}

          {currentTab === 'purchases' && (
            <PurchasesView
              purchaseInvoices={purchaseInvoices}
              products={products}
              suppliers={suppliers}
              settings={settings}
              onCreatePurchaseInvoice={handleCreatePurchaseInvoice}
              onUpdatePurchaseInvoice={handleUpdatePurchaseInvoice}
              onDeletePurchaseInvoice={handleDeletePurchaseInvoice}
              getSupplierBalance={getSupplierBalance}
              onDataReload={reloadData}
              isCreateModalOpenInitially={quickActionModal === 'new-purchase'}
              onCloseInitialModal={() => setQuickActionModal(null)}
            />
          )}

          {currentTab === 'sales' && (
            <SalesView
              invoices={invoices}
              products={products}
              customers={customers}
              settings={settings}
              onCreateInvoice={handleCreateInvoice}
              onUpdateInvoice={handleUpdateInvoice}
              onDeleteInvoice={handleDeleteInvoice}
              onDataReload={reloadData}
              isCreateModalOpenInitially={quickActionModal === 'new-invoice'}
              onCloseInitialModal={() => setQuickActionModal(null)}
            />
          )}

          {currentTab === 'returns' && (
            <ReturnsExchangesView
              settings={settings}
              invoices={invoices}
              purchaseInvoices={purchaseInvoices}
              products={products}
              onDataReload={reloadData}
            />
          )}

          {currentTab === 'reports' && (
            <ReportsView
              invoices={invoices}
              products={products}
              customers={customers}
              settings={settings}
            />
          )}

          {currentTab === 'customers' && (
            <CustomersView
              customers={customers}
              invoices={invoices}
              payments={customerPayments}
              settings={settings}
              onAddCustomer={handleAddCustomer}
              onUpdateCustomer={handleUpdateCustomer}
              onDeleteCustomer={handleDeleteCustomer}
              onAddPayment={handleAddCustomerPayment}
              onDeletePayment={handleDeleteCustomerPayment}
              getCustomerBalance={getCustomerBalance}
              isAddModalOpenInitially={quickActionModal === 'add-customer'}
              isPaymentModalOpenInitially={quickActionModal === 'customer-payment'}
              onCloseInitialModal={() => setQuickActionModal(null)}
            />
          )}

          {currentTab === 'suppliers' && (
            <SuppliersView
              suppliers={suppliers}
              transactions={supplierTransactions}
              purchaseInvoices={purchaseInvoices}
              settings={settings}
              onAddSupplier={handleAddSupplier}
              onUpdateSupplier={handleUpdateSupplier}
              onDeleteSupplier={handleDeleteSupplier}
              onAddTransaction={handleAddSupplierTransaction}
              onAddDualPayment={handleAddSupplierDualPayment}
              onAddCurrencySettlement={handleAddSupplierCurrencySettlement}
              onUpdateTransaction={handleUpdateSupplierTransaction}
              onDeleteTransaction={handleDeleteSupplierTransaction}
              onDeleteTransactions={handleDeleteSupplierTransactions}
              getSupplierBalance={getSupplierBalance}
            />
          )}

          {currentTab === 'other_debts' && (
            <OtherDebtsView
              settings={settings}
              onRefreshData={reloadData}
            />
          )}

          {currentTab === 'personal_debts' && (
            <PersonalDebtsView
              settings={settings}
              onRefreshData={reloadData}
            />
          )}

          {currentTab === 'financial_valuation' && (
            <FinancialValuationView
              settings={settings}
              onRefreshData={reloadData}
              onNavigate={handleNavigate}
            />
          )}

          {currentTab === 'expenses' && (
            <ExpensesView
              expenses={expenses}
              settings={settings}
              onAddExpense={handleAddExpense}
              onSettleExpense={handleSettleExpense}
              onDeleteExpense={handleDeleteExpense}
              isAddModalOpenInitially={quickActionModal === 'add-expense'}
              onCloseInitialModal={() => setQuickActionModal(null)}
            />
          )}
        </Suspense>
      </main>

      {/* Bottom Navigation for Phone / Mobile UX */}
      <BottomNavigation
        currentTab={currentTab}
        onSelectTab={navigateToTab}
        onOpenNewInvoice={() => {
          navigateToTab('sales');
          setQuickActionModal('new-invoice');
        }}
        onOpenSettings={() => setIsSettingsOpen(true)}
        hasPartner={Boolean(settings.hasPartner)}
      />

      {/* Settings & Backup Modal */}
      {isSettingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            settings={settings}
            onSaveSettings={handleSaveSettings}
            onDataReload={reloadData}
            licenseBadgeText={licenseState.badgeText}
            isLicensed={licenseState.isLicensed}
            onOpenActivation={() => {
              setIsSettingsOpen(false);
              setIsActivationModalOpen(true);
            }}
          />
        </Suspense>
      )}

      {/* Optional License Activation Dialog during Trial or Licensed View */}
      {isActivationModalOpen && (
        <Suspense fallback={null}>
          <ActivationScreen
            licenseState={licenseState}
            settings={settings}
            allowDismiss
            onClose={() => setIsActivationModalOpen(false)}
            onActivated={(nextState) => {
              setLicenseState(nextState);
              setIsActivationModalOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
