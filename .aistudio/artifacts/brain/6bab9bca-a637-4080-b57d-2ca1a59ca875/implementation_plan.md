# Comprehensive Audit and Repair Plan for Al-Ataya Food Distribution ERP

This plan establishes a rigorous, phased accounting and systems audit for the Al-Ataya food distribution ERP. It resolves confirmed data integrity risks, enforces atomic database transactions, ensures strict FIFO inventory costing, guarantees exact multi-currency debt and cash allocations, and validates all operations with isolated automated test suites.

> [!IMPORTANT]
> **Confirmed Architectural Decisions:**
> 1. **Database Persistence:** Enforcing a true SQLite relational engine (via SQL.js on Web/Testing and Capacitor SQLite on Android) to provide genuine ACID transactions (`BEGIN TRANSACTION`, `COMMIT`, `ROLLBACK`) and prevent partial writes.
> 2. **Execution Focus:** Concentrating execution immediately on **Phases 1 through 6** (Core Financial and Inventory Integrity) before advancing to peripheral features.
> 3. **Test Database Isolation:** Running all validation scenarios using a completely isolated in-memory test database instance so user production records are never touched or modified.

---

### 1. Overview & Core Concept

- **What It Does**: Conducts a complete 12-phase audit and surgical code remediation of the Al-Ataya food distribution ERP. The system handles wholesale grocery operations, batch inventory tracking (cartons and individual pieces), multi-currency invoices (USD and SYP), cashbox conversions, supplier payment allocations, and customer credit management.
- **Target Audience**: Wholesale food distribution managers, field delivery agents, and accountants operating offline in multi-currency environments.
- **Key Value**: Zero discrepancies between physical inventory and ledger balances, atomic transaction safety preventing partial saves, and audit-grade financial reporting.

---

### 2. User Experience & Integrity Standards

- **Zero UI Disruption**: The current RTL Arabic design, visual styling, navigation, and mobile-friendly layouts remain intact.
- **Transactional Safety in UI**:
  - Save actions across Sales, Purchases, Cashbox, and Debt Collection execute atomically with unified rollback.
  - No operation displays a success notification unless the entire multi-table transaction commits successfully to disk.
- **Transparency in Recommendations & Reporting**:
  - The Smart Advisor clearly separates verified quantitative metrics from advisory suggestions.
  - Products with insufficient history are explicitly tagged rather than producing speculative alerts.

---

### 3. Key Product Decisions & Trade-Offs

- **Decision 1: Full In-Memory SQLite Testing vs Shared Test DB**
  - *Chosen Approach*: Instantiate an isolated in-memory SQLite database instance for all automated audit suites.
  - *Why*: Guarantees 100% reproducibility and prevents test runs from wiping or polluting actual user invoices and inventory balances.
  - *Alternatives Considered*: Backing up and restoring user storage before and after test runs was rejected to eliminate the risk of accidental data loss during test aborts.

- **Decision 2: Strict Dual-Currency Ledger vs Auto-Conversion**
  - *Chosen Approach*: Keep SYP and USD balances strictly separated in their historical original currencies. Currency conversion only occurs at the explicit historical exchange rate recorded on the specific transaction.
  - *Why*: Wholesale markets experience rapid exchange rate volatility; converting historical debts with current spot rates creates artificial, false accounting profits or losses.

- **Decision 3: Atomic Multi-Table Mutation Protocol**
  - *Chosen Approach*: Wrap composite financial events (e.g. Sales Invoice creation = stock reduction + FIFO batch consumption + cashbox inflow + customer debt adjustment) into an atomic database transaction.
  - *Why*: Prevents orphan records and inconsistent inventory balances if a failure occurs halfway through processing.

---

### 4. Technical Architecture & Data Strategy

```
┌────────────────────────────────────────────────────────────────────────┐
│                        User Interface Views (React 19)                │
│  [Dashboard] [Sales] [Purchases] [Customers] [Suppliers] [Cashbox]     │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Calls
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                   Domain Accounting & Business Logic                   │
│   • FIFO Inventory Batch Engine       • Multi-Currency Debt Allocator   │
│   • Smart Advisor Diagnostics          • Currency Exchange Harmonizer   │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Atomic Unit of Work
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                    Persistence & Database Gateway                      │
│   • LocalDatabase Facade (`src/services/db.ts`)                        │
│   • SqliteService (`src/services/sqlite.ts`)                           │
│     - Android: Native `@capacitor-community/sqlite`                   │
│     - Web / Node Tests: `sql.js` In-Memory SQLite Engine               │
│     - ACID Wrapper: BEGIN TRANSACTION -> EXECUTE -> COMMIT / ROLLBACK   │
└────────────────────────────────────────────────────────────────────────┘
```

#### Detailed Execution Roadmap (Phases 1 - 6 Priority)

1. **Phase 1: Project Inventory & Architectural Mapping**
   - Verify all existing dependencies, schemas, and routes.
   - Establish baseline health metrics with `npm run lint` and `npm test`.

2. **Phase 2: Persistence & Atomic Transaction Hardening**
   - Ensure all write operations execute inside genuine transactions.
   - Test aborted saves, forced exceptions, and verify that partial saves are impossible.

3. **Phase 3: Smart Advisor Precision & React Hook Stabilization**
   - Confirm unconditional hook order in `SmartAdvisorModal`.
   - Enforce exact USD-normalized carton cost comparison and data insufficiency classification.

4. **Phase 4: FIFO Inventory Costing & Batch Integrity**
   - Audit `InventoryBatch` consumption, invoice edits, and invoice deletions.
   - Verify that total product stock strictly equals the sum of unconsumed batches at all times with zero negative quantities allowed.

5. **Phase 5: Purchases & Supplier Multi-Currency Reconciliation**
   - Audit multi-currency purchase items (`USD` / `SYP`) preserving historical invoice exchange rates.
   - Verify supplier overpayments are logged as positive business credits and not duplicate debts.

6. **Phase 6: Sales, Customer Debt, & Credit Allocation Audit**
   - Ensure customer payments are accurately allocated across past invoices.
   - Guarantee customer overpayments are recorded as unapplied customer credits rather than artificial revenue.

7. **Subsequent Phases (7 - 12)**:
   - Phase 7: Cashbox multi-currency transfers & currency exchange ledger.
   - Phase 8: Operational profit vs equity distinction (excluding unrealized FX fluctuations).
   - Phase 9: Physical inventory & cash reconciliation workflows.
   - Phase 10: Complete offline backup validation & non-destructive restore.
   - Phase 11: Ancillary feature auditing (Thermal Bluetooth printing, search, offline persistence).
   - Phase 12: Final integrated test suite execution and delivery of `FINAL_AUDIT_REPORT.md`.
