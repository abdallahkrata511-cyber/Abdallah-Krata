import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource/cairo/400.css';
import '@fontsource/cairo/500.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import '@fontsource/cairo/800.css';
import '@fontsource/cairo/900.css';
import App from './App.tsx';
import './index.css';
import { LocalDatabase } from './services/db';

const rootElement = document.getElementById('root')!;
const root = createRoot(rootElement);

LocalDatabase.init()
  .then(() => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  })
  .catch((err) => {
    console.error('Fatal database initialization error:', err);
    root.render(
      <div className="min-h-screen flex items-center justify-center bg-slate-900 text-white p-6 font-sans text-right" dir="rtl">
        <div className="max-w-md w-full bg-slate-800 border border-red-500/50 rounded-2xl p-6 shadow-2xl text-center space-y-4">
          <div className="w-16 h-16 bg-red-500/20 text-red-400 rounded-full flex items-center justify-center mx-auto text-3xl">
            ⚠️
          </div>
          <h2 className="text-xl font-bold text-red-400">خطأ في تهيئة قاعدة البيانات</h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            تعذر فتح أو تهيئة قاعدة بيانات التطبيق المحلية. يرجى إعادة تشغيل التطبيق أو مراجعة أذونات التخزين.
          </p>
          <div className="p-3 bg-slate-950/60 rounded-xl text-xs text-red-300 font-mono text-left break-all">
            {err?.message || String(err)}
          </div>
          <button
            onClick={() => window.location.reload()}
            className="w-full py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow transition cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      </div>,
    );
  });
