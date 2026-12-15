import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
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
import { BottomNavigation } from './components/layout/BottomNavigation';
import { DashboardView } from './components/dashboard/DashboardView';
import { CashBoxView } from './components/cashbox/CashBoxView';
import { ProductsView } from './components/products/ProductsView';
import { PurchasesView } from './components/purchases/PurchasesView';
import { SalesView } from './components/sales/SalesView';
import { CustomersView } from './components/customers/CustomersView';
import { SuppliersView } from './components/suppliers/SuppliersView';
import { ExpensesView } from './components/expenses/ExpensesView';
import { PartnersView } from './components/partners/PartnersView';
import { UsdExchangeView } from './components/cashbox/UsdExchangeView';
import { ProfitsView } from './components/profits/ProfitsView';
import { OtherDebtsView } from './components/debts/OtherDebtsView';
import { PersonalDebtsView } from './components/debts/PersonalDebtsView';
import { FinancialValuationView } from './components/valuation/FinancialValuationView';
import { ReportsView } from './components/reports/ReportsView';
import { ReturnsExchangesView } from './components/returns/ReturnsExchangesView';
import { SettingsModal } from './components/settings/SettingsModal';

export default function App() {
  // Section-based Navigation Stack for true Android Back Button behavior
  const [navStack, setNavStack] = useState<ActiveTab[]>(['dashboard']);
  const navStackRef = useRef<ActiveTab[]>(navStack);
  navStackRef.current = navStack;
  const currentTab = navStack[navStack.length - 1] || 'dashboard';

  // Core Data States
  const [products, setProducts] = useState<Product[]>(() => LocalDatabase.getProducts());
  const [invoices, setInvoices] = useState<Invoice[]>(() => LocalDatabase.getInvoices());
  const [purchaseInvoices, setPurchaseInvoices] = useState<PurchaseInvoice[]>(() => LocalDatabase.getPurchaseInvoices());
  const [customers, setCustomers] = useState<Customer[]>(() => LocalDatabase.getCustomers());
  const [customerPayments, setCustomerPayments] = useState<CustomerPayment[]>(() => LocalDatabase.getCustomerPayments());
  const [suppliers, setSuppliers] = useState<Supplier[]>(() => LocalDatabase.getSuppliers());
  const [supplierTransactions, setSupplierTransactions] = useState<SupplierTransaction[]>(() => LocalDatabase.getSupplierTransactions());
  const [expenses, setExpenses] = useState<Expense[]>(() => LocalDatabase.getExpenses());
  const [settings, setSettings] = useState<AppSettings>(() => LocalDatabase.getSettings());

  // Modal states
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Quick Action triggers
  const [quickActionModal, setQuickActionModal] = useState<string | null>(null);
  const quickActionRef = useRef<string | null>(quickActionModal);
  quickActionRef.current = quickActionModal;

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
    // 1. Always close topmost open dialog/modal/picker/drawer/subview first
    if (backNavigation.dispatchTop()) {
      if (fromPopState && typeof window !== 'undefined' && window.history?.pushState) {
        if (backNavigation.hasHandlers() || navStackRef.current.length > 1) {
          window.history.pushState({ appGuard: true }, '', window.location.hash || '#dashboard');
        }
      }
      return true;
    }

    // 2. Clear any pending quick action trigger
    if (quickActionRef.current) {
      setQuickActionModal(null);
      if (fromPopState && typeof window !== 'undefined' && window.history?.pushState && navStackRef.current.length > 1) {
        window.history.pushState({ appGuard: true }, '', window.location.hash || '#dashboard');
      }
      return true;
    }

    // 3. Pop section stack cleanly toward dashboard
    const { nextStack, didPop } = popSectionTab(navStackRef.current);
    if (didPop) {
      setNavStack(nextStack);
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        const targetTab = nextStack[nextStack.length - 1] || 'dashboard';
        if (fromPopState && nextStack.length > 1 && window.history.pushState) {
          window.history.pushState({ appGuard: true, tab: targetTab }, '', `#${targetTab}`);
        } else {
          window.history.replaceState({ appRoot: targetTab === 'dashboard', tab: targetTab }, '', `#${targetTab}`);
        }
      }
      return true;
    }

    return false;
  }, []);

  // Single global setup for Hardware Back Button, Escape key, and Browser popstate
  useEffect(() => {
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
            // Only minimize/exit when already on root dashboard with zero open overlays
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
  }, [performBackStep]);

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
  const handleAddProduct = (
    p: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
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

  const handleAddCustomerPayment = (
    p: Omit<CustomerPayment, 'id' | 'createdAt'>
  ) => {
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

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060B16] text-slate-900 dark:text-slate-100 flex flex-col antialiased selection:bg-cyan-500/30 selection:text-cyan-200 font-display transition-colors duration-200">
      {/* Main Content Area */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 pt-4 pb-24">
        <AnimatePresence mode="wait">
          <motion.div
            key={currentTab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
          >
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
          </motion.div>
        </AnimatePresence>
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
      />

      {/* Settings & Backup Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onSaveSettings={handleSaveSettings}
        onDataReload={reloadData}
      />
    </div>
  );
}
