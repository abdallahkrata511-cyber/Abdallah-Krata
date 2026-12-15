import React, { useState, useEffect } from 'react';
import {
  Bluetooth,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Printer,
  Unplug,
  Settings2,
  Radio,
  Smartphone,
  Usb,
} from 'lucide-react';
import {
  BluetoothThermalPrinter,
  DiscoveredPrinter,
  UsbPrinterDevice,
  PrinterConnectionType,
} from '../../services/bluetoothPrinter';
import { Modal } from '../common/Modal';

interface BluetoothPrinterModalProps {
  isOpen: boolean;
  onClose: () => void;
  centerName?: string;
}

export const BluetoothPrinterModal: React.FC<BluetoothPrinterModalProps> = ({
  isOpen,
  onClose,
  centerName = 'مركز العطايا',
}) => {
  const [connectionMode, setConnectionMode] = useState<PrinterConnectionType>('bluetooth');
  const [isConnected, setIsConnected] = useState(false);
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [deviceAddress, setDeviceAddress] = useState<string | null>(null);
  const [selectedAddress, setSelectedAddress] = useState<string>('');
  const [pairedDevices, setPairedDevices] = useState<DiscoveredPrinter[]>([]);
  const [usbDevices, setUsbDevices] = useState<UsbPrinterDevice[]>([]);
  const [selectedUsbId, setSelectedUsbId] = useState<number | undefined>(undefined);
  const [paperWidth, setPaperWidth] = useState<'58mm' | '80mm'>(
    BluetoothThermalPrinter.getPaperWidth()
  );
  const [isLoadingDevices, setIsLoadingDevices] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);

  const loadDevices = async (modeOverride?: PrinterConnectionType) => {
    const activeMode = modeOverride || connectionMode;
    setIsLoadingDevices(true);
    setStatusMessage(null);
    try {
      if (activeMode === 'usb') {
        const uDevices = await BluetoothThermalPrinter.getUsbDevices();
        setUsbDevices(uDevices);
        if (uDevices.length > 0 && !selectedUsbId) {
          setSelectedUsbId(uDevices[0].deviceId);
        }
      } else {
        const devices = await BluetoothThermalPrinter.getPairedDevices();
        setPairedDevices(devices);
        if (devices.length > 0) {
          const saved = devices.find((d) => d.isSaved);
          if (saved) {
            setSelectedAddress(saved.address || saved.id);
          } else if (!selectedAddress) {
            setSelectedAddress(devices[0].address || devices[0].id);
          }
        }
      }
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || (activeMode === 'usb' ? 'تعذر جلب طابعات USB المتصلة' : 'تعذر جلب قائمة الأجهزة المقترنة بالبلوتوث'),
        type: 'error',
      });
    } finally {
      setIsLoadingDevices(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      BluetoothThermalPrinter.isConnected().then((conn) => {
        setIsConnected(conn);
        setDeviceName(BluetoothThermalPrinter.getConnectedDeviceName());
        const addr = BluetoothThermalPrinter.getConnectedDeviceAddress();
        setDeviceAddress(addr);
        if (addr && addr.startsWith('USB:')) {
          setConnectionMode('usb');
        }
      });
      setPaperWidth(BluetoothThermalPrinter.getPaperWidth());
      loadDevices();
    }
  }, [isOpen]);

  const handleConnect = async (targetAddress?: string) => {
    const addressToUse = targetAddress || selectedAddress;
    setIsConnecting(true);
    setStatusMessage({
      text: 'جاري فتح قناة Bluetooth RFCOMM مع الطابعة...',
      type: 'info',
    });

    try {
      const res = await BluetoothThermalPrinter.connect(addressToUse);
      if (res.success) {
        setIsConnected(true);
        setDeviceName(res.deviceName || 'Xprinter XP-P801A');
        setDeviceAddress(res.address || addressToUse);
        setStatusMessage({
          text: `تم الاتصال بنجاح بالطابعة: ${res.deviceName || 'Xprinter XP-P801A'} ✓`,
          type: 'success',
        });
      } else {
        setStatusMessage({
          text: res.error || 'فشل الاتصال بالطابعة',
          type: 'error',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || 'حدث خطأ أثناء الاتصال',
        type: 'error',
      });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleConnectUsb = async (deviceId?: number) => {
    const idToUse = deviceId ?? selectedUsbId;
    setIsConnecting(true);
    setStatusMessage({
      text: 'جاري الاتصال بطابعة USB عبر كابل OTG...',
      type: 'info',
    });

    try {
      const res = await BluetoothThermalPrinter.connectUsb(idToUse);
      if (res.success) {
        setIsConnected(true);
        setDeviceName(res.deviceName || 'طابعة USB حرارية');
        setDeviceAddress(res.deviceId ? `USB:${res.deviceId}` : 'USB');
        setStatusMessage({
          text: `تم الاتصال بنجاح بطابعة USB: ${res.deviceName || 'طابعة حرارية'} ✓`,
          type: 'success',
        });
      } else {
        setStatusMessage({
          text: res.error || 'فشل الاتصال بطابعة USB',
          type: 'error',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || 'حدث خطأ أثناء الاتصال عبر USB',
        type: 'error',
      });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await BluetoothThermalPrinter.disconnect();
    setIsConnected(false);
    setDeviceName(null);
    setDeviceAddress(null);
    setStatusMessage({ text: 'تم فصل الاتصال بالطابعة', type: 'info' });
  };

  const handleTestPrint = async () => {
    setIsTesting(true);
    setStatusMessage({
      text: 'جاري إرسال تذكرة فحص الاتصال والخط العربي إلى الطابعة...',
      type: 'info',
    });

    try {
      const ok = await BluetoothThermalPrinter.printTestReceipt(centerName);
      if (ok) {
        setStatusMessage({
          text: 'تمت طباعة فحص الاتصال بنجاح ✓ (تم إرسال تذكرة الفحص والأرقام)',
          type: 'success',
        });
      } else {
        setStatusMessage({
          text: 'تعذر إرسال أمر الطباعة. تأكد من تشغيل الطابعة وتوصيل الورق.',
          type: 'error',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || 'خطأ أثناء إرسال تذكرة الاختبار للطابعة',
        type: 'error',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handlePaperWidthChange = (width: '58mm' | '80mm') => {
    setPaperWidth(width);
    BluetoothThermalPrinter.setPaperWidth(width);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="إعدادات طابعة الفواتير الحرارية (Xprinter XP-P801A)"
      maxWidth="max-w-md"
    >
      <div className="space-y-4 text-slate-800 dark:text-slate-200 font-display text-right">
        {/* Connection Status Card */}
        <div
          className={`glass-subcard p-4 rounded-2xl transition-all ${
            isConnected ? 'border-emerald-500/35' : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center ${
                  isConnected
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                }`}
              >
                {connectionMode === 'usb' || deviceAddress?.startsWith('USB:') ? (
                  <Usb className="w-5 h-5" />
                ) : (
                  <Bluetooth className="w-5 h-5" />
                )}
              </div>
              <div>
                <h4 className="text-sm font-bold">
                  {isConnected ? deviceName || 'Xprinter XP-P801A' : 'غير متصل بطابعة'}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isConnected
                    ? `متصل وجاهز للطباعة (${deviceAddress || 'Bluetooth / USB'})`
                    : 'اختر طريقة الاتصال (بلوتوث أو كابل USB OTG)'}
                </p>
              </div>
            </div>

            {isConnected && (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 rounded-lg">
                <CheckCircle2 className="w-3.5 h-3.5" />
                متصل
              </span>
            )}
          </div>
        </div>

        {/* Connection Type Switcher (Bluetooth vs USB OTG) */}
        <div className="glass-subcard grid grid-cols-2 gap-2 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => {
              setConnectionMode('bluetooth');
              loadDevices('bluetooth');
            }}
            className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              connectionMode === 'bluetooth'
                ? 'btn-neon-primary'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800/60'
            }`}
          >
            <Bluetooth className="w-3.5 h-3.5" />
            <span>طابعة بلوتوث</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setConnectionMode('usb');
              loadDevices('usb');
            }}
            className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              connectionMode === 'usb'
                ? 'btn-neon-primary'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800/60'
            }`}
          >
            <Usb className="w-3.5 h-3.5" />
            <span>طابعة USB (OTG)</span>
          </button>
        </div>

        {/* Paired Bluetooth Devices OR USB OTG Devices */}
        {connectionMode === 'bluetooth' ? (
          <div className="glass-subcard p-3.5 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Radio className="w-4 h-4 text-sky-600 dark:text-cyan-400" />
                <span>الأجهزة المقترنة بالبلوتوث (Paired Devices):</span>
              </label>
              <button
                type="button"
                onClick={() => loadDevices('bluetooth')}
                disabled={isLoadingDevices}
                className="text-xs text-sky-600 dark:text-cyan-400 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDevices ? 'animate-spin' : ''}`} />
                <span>تحديث</span>
              </button>
            </div>

            {pairedDevices.length === 0 ? (
              <div className="glass-card p-3 text-center rounded-xl border border-dashed border-slate-300/60 dark:border-cyan-500/20 text-xs text-slate-500 dark:text-slate-400">
                لم يتم العثور على أجهزة بلوتوث مقترنة. يرجى إقران طابعة Xprinter من إعدادات البلوتوث في الهاتف أولاً.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {pairedDevices.map((dev) => {
                  const devAddr = dev.address || dev.id;
                  const isSelected = selectedAddress === devAddr;
                  const isCurrentConnected = isConnected && deviceAddress === devAddr;

                  return (
                    <div
                      key={devAddr}
                      onClick={() => setSelectedAddress(devAddr)}
                      className={`p-2.5 rounded-xl border cursor-pointer transition flex items-center justify-between text-xs ${
                        isSelected
                          ? 'border-cyan-400 bg-cyan-500/15 text-slate-900 dark:text-cyan-200'
                          : 'glass-card border-slate-200/70 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <div
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                            isSelected ? 'border-cyan-400' : 'border-slate-400'
                          }`}
                        >
                          {isSelected && <div className="w-2 h-2 rounded-full bg-cyan-400" />}
                        </div>
                        <div>
                          <div className="font-bold flex items-center gap-1.5">
                            <span>{dev.name}</span>
                            {dev.isSaved && (
                              <span className="text-[10px] bg-amber-500/20 text-amber-700 dark:text-amber-300 px-1.5 py-0.2 rounded-sm">
                                محفوظة
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono" dir="ltr">
                            {devAddr}
                          </div>
                        </div>
                      </div>

                      {isCurrentConnected ? (
                        <span className="text-[11px] font-bold text-emerald-500 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          متصل الآن
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedAddress(devAddr);
                            handleConnect(devAddr);
                          }}
                          disabled={isConnecting}
                          className="btn-neon-primary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          اتصال
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="glass-subcard p-3.5 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Usb className="w-4 h-4 text-sky-600 dark:text-cyan-400" />
                <span>طابعات USB المتصلة عبر OTG:</span>
              </label>
              <button
                type="button"
                onClick={() => loadDevices('usb')}
                disabled={isLoadingDevices}
                className="text-xs text-sky-600 dark:text-cyan-400 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDevices ? 'animate-spin' : ''}`} />
                <span>فحص USB</span>
              </button>
            </div>

            {usbDevices.length === 0 ? (
              <div className="glass-card p-3 text-center rounded-xl border border-dashed border-slate-300/60 dark:border-cyan-500/20 text-xs text-slate-500 dark:text-slate-400">
                لم يتم العثور على طابعة USB متصلة حالياً. وصّل الطابعة عبر وصلة OTG ثم اضغط "فحص USB".
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {usbDevices.map((uDev) => {
                  const isSelected = selectedUsbId === uDev.deviceId;
                  const isCurrentConnected = isConnected && deviceAddress === `USB:${uDev.deviceId}`;

                  return (
                    <div
                      key={uDev.deviceId}
                      onClick={() => setSelectedUsbId(uDev.deviceId)}
                      className={`p-2.5 rounded-xl border cursor-pointer transition flex items-center justify-between text-xs ${
                        isSelected
                          ? 'border-cyan-400 bg-cyan-500/15 text-slate-900 dark:text-cyan-200'
                          : 'glass-card border-slate-200/70 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Usb className="w-4 h-4 text-cyan-400 shrink-0" />
                        <div>
                          <div className="font-bold">{uDev.productName}</div>
                          <div className="text-[10px] text-slate-400 font-mono" dir="ltr">
                            VID:{uDev.vendorId} PID:{uDev.productId} (ID:{uDev.deviceId})
                          </div>
                        </div>
                      </div>

                      {isCurrentConnected ? (
                        <span className="text-[11px] font-bold text-emerald-500 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          متصل الآن
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedUsbId(uDev.deviceId);
                            handleConnectUsb(uDev.deviceId);
                          }}
                          disabled={isConnecting}
                          className="btn-neon-primary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          اتصال
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Paper Width Selection */}
        <div className="glass-subcard p-3.5 rounded-xl space-y-2">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Settings2 className="w-4 h-4 text-sky-600 dark:text-cyan-400" />
            <span>عرض ورق الطابعة الحرارية:</span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handlePaperWidthChange('80mm')}
              className={`py-2 px-3 rounded-lg text-xs font-bold border transition cursor-pointer ${
                paperWidth === '80mm'
                  ? 'btn-neon-primary border-transparent'
                  : 'btn-glass-secondary'
              }`}
            >
              طابعة 80 ملم (XP-P801A الافتراضية)
            </button>
            <button
              type="button"
              onClick={() => handlePaperWidthChange('58mm')}
              className={`py-2 px-3 rounded-lg text-xs font-bold border transition cursor-pointer ${
                paperWidth === '58mm'
                  ? 'btn-neon-primary border-transparent'
                  : 'btn-glass-secondary'
              }`}
            >
              طابعة 58 ملم (المصغرة)
            </button>
          </div>
        </div>

        {/* Status Alert Message */}
        {statusMessage && (
          <div
            className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                : statusMessage.type === 'error'
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                : 'bg-cyan-500/15 text-sky-700 dark:text-cyan-300 border border-cyan-500/30'
            }`}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-500" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* Actions Buttons */}
        <div className="space-y-2 pt-2">
          {!isConnected ? (
            connectionMode === 'usb' ? (
              <button
                type="button"
                onClick={() => handleConnectUsb()}
                disabled={isConnecting || usbDevices.length === 0}
                className="btn-neon-primary w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl disabled:opacity-50 text-sm cursor-pointer"
              >
                {isConnecting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Usb className="w-4 h-4" />
                )}
                <span>{isConnecting ? 'جاري الاتصال بطابعة USB...' : 'اتصال بطابعة USB المحددة'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleConnect()}
                disabled={isConnecting || !selectedAddress}
                className="btn-neon-primary w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl disabled:opacity-50 text-sm cursor-pointer"
              >
                {isConnecting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Bluetooth className="w-4 h-4" />
                )}
                <span>{isConnecting ? 'جاري الاتصال بالطابعة...' : 'اتصال بالطابعة المحددة'}</span>
              </button>
            )
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleTestPrint}
                disabled={isTesting}
                className="flex items-center justify-center gap-2 py-2.5 px-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shadow-xs transition active:scale-95 disabled:opacity-50 text-xs sm:text-sm cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>{isTesting ? 'جاري الطباعة...' : 'اختبار الطباعة'}</span>
              </button>

              <button
                type="button"
                onClick={handleDisconnect}
                className="btn-glass-secondary flex items-center justify-center gap-2 py-2.5 px-3 hover:text-rose-500 rounded-xl text-xs sm:text-sm cursor-pointer"
              >
                <Unplug className="w-4 h-4" />
                <span>فصل الاتصال</span>
              </button>
            </div>
          )}

          <div className="glass-subcard p-2.5 rounded-xl text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-300">
              <Smartphone className="w-3.5 h-3.5 text-emerald-500" />
              <span>طريقة عمل الطباعة:</span>
            </div>
            <p className="leading-relaxed">
              يتم تحويل الفاتورة الحرارية داخل تطبيق الأندرويد مباشرة إلى صورة نقطية عالية الدقة (ESC/POS Raster) وإرسالها عبر البلوتوث أو كابل USB OTG لتطابق مواصفات Xprinter XP-P801A، مما يضمن ظهور الكلمات العربية والأرقام مشبكة وواضحة تماماً.
            </p>
          </div>
        </div>
      </div>
    </Modal>
  );
};
