package com.abdullahataya.fooddistribution;

import android.Manifest;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Base64;
import android.util.Log;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Set;
import java.util.UUID;

/**
 * ThermalPrinterPlugin:
 * Direct Android Native Bluetooth Classic (RFCOMM / SPP) & USB Host OTG plugin for Capacitor.
 * Built for Xprinter XP-P801A (80mm), 58mm thermal printers, and USB OTG ESC/POS printers.
 */
@CapacitorPlugin(
        name = "ThermalPrinter",
        permissions = {
                @Permission(strings = {Manifest.permission.BLUETOOTH_CONNECT}, alias = "bluetooth_connect"),
                @Permission(strings = {Manifest.permission.BLUETOOTH_SCAN}, alias = "bluetooth_scan")
        }
)
public class ThermalPrinterPlugin extends Plugin {

    private static final String TAG = "ThermalPrinterPlugin";
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");
    private static final String PREFS_NAME = "AlAtayaPrinterPrefs";
    private static final String KEY_SAVED_MAC = "saved_printer_mac";
    private static final String KEY_SAVED_NAME = "saved_printer_name";
    private static final String KEY_CONN_TYPE = "saved_printer_conn_type";
    private static final String KEY_SAVED_USB_ID = "saved_printer_usb_id";
    private static final String ACTION_USB_PERMISSION = "com.abdullahataya.fooddistribution.USB_PERMISSION";

    private BluetoothSocket bluetoothSocket = null;
    private OutputStream outputStream = null;

    private UsbDevice usbDevice = null;
    private UsbInterface usbInterface = null;
    private UsbEndpoint usbOutEndpoint = null;
    private UsbDeviceConnection usbConnection = null;

    private String activeConnectionType = null; // "bluetooth" | "usb"
    private String connectedDeviceName = null;
    private String connectedDeviceAddress = null;

    private BluetoothAdapter getAdapter() {
        return BluetoothAdapter.getDefaultAdapter();
    }

    private boolean hasConnectPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    @PermissionCallback
    private void onBluetoothPermForPaired(PluginCall call) {
        if (getPermissionState("bluetooth_connect") == PermissionState.GRANTED || hasConnectPermission()) {
            fetchAndResolvePairedDevices(call);
        } else {
            call.reject("يرجى منح صلاحية البلوتوث (الأجهزة القريبة) للتطبيق من إعدادات الهاتف للوصول إلى الطابعات المقترنة.");
        }
    }

    @PermissionCallback
    private void onBluetoothPermForConnect(PluginCall call) {
        if (getPermissionState("bluetooth_connect") == PermissionState.GRANTED || hasConnectPermission()) {
            connectBluetoothInternal(call);
        } else {
            call.reject("تم رفض صلاحية الاتصال بالبلوتوث (BLUETOOTH_CONNECT).");
        }
    }

    @PluginMethod
    public void getPairedDevices(PluginCall call) {
        BluetoothAdapter adapter = getAdapter();
        if (adapter == null) {
            call.reject("الجهاز لا يدعم البلوتوث");
            return;
        }

        if (!adapter.isEnabled()) {
            call.reject("البلوتوث غير مفعّل على جهازك. يرجى تفعيل البلوتوث أولاً.");
            return;
        }

        if (!hasConnectPermission()) {
            requestPermissionForAlias("bluetooth_connect", call, "onBluetoothPermForPaired");
            return;
        }

        fetchAndResolvePairedDevices(call);
    }

    private void fetchAndResolvePairedDevices(PluginCall call) {
        BluetoothAdapter adapter = getAdapter();
        if (adapter == null) {
            call.reject("الجهاز لا يدعم البلوتوث");
            return;
        }
        try {
            Set<BluetoothDevice> pairedDevices = adapter.getBondedDevices();
            JSArray devicesList = new JSArray();

            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String savedMac = prefs.getString(KEY_SAVED_MAC, "");

            if (pairedDevices != null) {
                for (BluetoothDevice device : pairedDevices) {
                    JSObject devObj = new JSObject();
                    String name = device.getName();
                    String address = device.getAddress();
                    devObj.put("name", name != null ? name : "طابعة بلوتوث غير معروفة");
                    devObj.put("address", address);
                    devObj.put("isSaved", address.equalsIgnoreCase(savedMac));
                    devicesList.put(devObj);
                }
            }

            JSObject ret = new JSObject();
            ret.put("devices", devicesList);
            call.resolve(ret);
        } catch (SecurityException e) {
            Log.e(TAG, "SecurityException while getting paired devices", e);
            call.reject("صلاحيات البلوتوث مرفوضة: " + e.getMessage());
        } catch (Exception e) {
            Log.e(TAG, "Error getting paired devices", e);
            call.reject("خطأ أثناء جلب الطابعات المقترنة: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getUsbDevices(PluginCall call) {
        try {
            UsbManager usbManager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
            JSArray list = new JSArray();
            if (usbManager != null) {
                HashMap<String, UsbDevice> deviceMap = usbManager.getDeviceList();
                if (deviceMap != null) {
                    for (UsbDevice dev : deviceMap.values()) {
                        boolean isPrinterOrBulkOut = hasPrinterOrBulkOutInterface(dev);
                        if (!isPrinterOrBulkOut) continue;

                        JSObject obj = new JSObject();
                        obj.put("deviceId", dev.getDeviceId());
                        obj.put("deviceName", dev.getDeviceName());
                        String prodName = null;
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                            prodName = dev.getProductName();
                        }
                        if (prodName == null || prodName.trim().isEmpty()) {
                            prodName = "طابعة USB (" + dev.getVendorId() + ":" + dev.getProductId() + ")";
                        }
                        obj.put("productName", prodName);
                        obj.put("vendorId", dev.getVendorId());
                        obj.put("productId", dev.getProductId());
                        obj.put("hasPermission", usbManager.hasPermission(dev));
                        list.put(obj);
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("devices", list);
            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "Error listing USB devices", e);
            call.reject("تعذر جلب أجهزة USB: " + e.getMessage());
        }
    }

    private boolean hasPrinterOrBulkOutInterface(UsbDevice dev) {
        if (dev == null) return false;
        for (int i = 0; i < dev.getInterfaceCount(); i++) {
            UsbInterface intf = dev.getInterface(i);
            for (int e = 0; e < intf.getEndpointCount(); e++) {
                UsbEndpoint ep = intf.getEndpoint(e);
                if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.getDirection() == UsbConstants.USB_DIR_OUT) {
                    return true;
                }
            }
        }
        return false;
    }

    @PluginMethod
    public void connect(PluginCall call) {
        BluetoothAdapter adapter = getAdapter();
        if (adapter == null || !adapter.isEnabled()) {
            call.reject("البلوتوث غير مفعّل");
            return;
        }

        if (!hasConnectPermission()) {
            requestPermissionForAlias("bluetooth_connect", call, "onBluetoothPermForConnect");
            return;
        }

        connectBluetoothInternal(call);
    }

    private void connectBluetoothInternal(PluginCall call) {
        String address = call.getString("address");
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);

        if (address == null || address.trim().isEmpty()) {
            address = prefs.getString(KEY_SAVED_MAC, null);
        }

        if (address == null || address.trim().isEmpty()) {
            call.reject("لم يتم تحديد طابعة. يرجى اختيار طابعة مقترنة من القائمة أولاً.");
            return;
        }

        BluetoothAdapter adapter = getAdapter();
        if (adapter == null || !adapter.isEnabled()) {
            call.reject("البلوتوث غير مفعّل");
            return;
        }

        final String targetMac = address.trim();

        new Thread(() -> {
            try {
                if ("bluetooth".equals(activeConnectionType)
                        && bluetoothSocket != null
                        && bluetoothSocket.isConnected()
                        && targetMac.equalsIgnoreCase(connectedDeviceAddress)) {
                    JSObject ret = new JSObject();
                    ret.put("success", true);
                    ret.put("deviceName", connectedDeviceName);
                    ret.put("address", connectedDeviceAddress);
                    ret.put("connectionType", "bluetooth");
                    call.resolve(ret);
                    return;
                }

                closeConnection();
                adapter.cancelDiscovery();

                BluetoothDevice device = adapter.getRemoteDevice(targetMac);
                String devName = device.getName() != null ? device.getName() : "طابعة حرارية";

                BluetoothSocket socket = null;
                try {
                    socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                    socket.connect();
                } catch (IOException e1) {
                    Log.w(TAG, "Standard SPP connection failed, attempting fallback reflection socket...", e1);
                    try {
                        Method m = device.getClass().getMethod("createRfcommSocket", int.class);
                        socket = (BluetoothSocket) m.invoke(device, 1);
                        if (socket != null) {
                            socket.connect();
                        }
                    } catch (Exception e2) {
                        Log.e(TAG, "Fallback socket connection also failed", e2);
                        call.reject("فشل الاتصال بالطابعة (" + devName + "). تأكد من تشغيلها وقرب المسافة.");
                        return;
                    }
                }

                if (socket == null || !socket.isConnected()) {
                    call.reject("تعذر فتح قناة الاتصال مع الطابعة (" + devName + ")");
                    return;
                }

                bluetoothSocket = socket;
                outputStream = socket.getOutputStream();
                activeConnectionType = "bluetooth";
                connectedDeviceName = devName;
                connectedDeviceAddress = targetMac;

                prefs.edit()
                        .putString(KEY_SAVED_MAC, targetMac)
                        .putString(KEY_SAVED_NAME, devName)
                        .putString(KEY_CONN_TYPE, "bluetooth")
                        .apply();

                try {
                    outputStream.write(new byte[]{0x1B, 0x40});
                    outputStream.flush();
                } catch (Exception ignored) {}

                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("deviceName", devName);
                ret.put("address", targetMac);
                ret.put("connectionType", "bluetooth");
                call.resolve(ret);

            } catch (SecurityException e) {
                Log.e(TAG, "Security exception connecting to printer", e);
                call.reject("صلاحيات البلوتوث غير متوفرة: " + e.getMessage());
            } catch (Exception e) {
                Log.e(TAG, "General exception connecting to printer", e);
                call.reject("حدث خطأ أثناء الاتصال بالطابعة: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void connectUsb(PluginCall call) {
        UsbManager usbManager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        if (usbManager == null) {
            call.reject("خدمة USB غير متوفرة على هذا الجهاز.");
            return;
        }

        Integer reqId = call.getInt("deviceId");
        HashMap<String, UsbDevice> map = usbManager.getDeviceList();
        UsbDevice target = null;

        if (map != null) {
            for (UsbDevice dev : map.values()) {
                if (reqId != null && dev.getDeviceId() == reqId) {
                    target = dev;
                    break;
                }
                if (reqId == null && hasPrinterOrBulkOutInterface(dev)) {
                    target = dev;
                    break;
                }
            }
        }

        if (target == null) {
            call.reject("لم يتم العثور على طابعة USB متصلة. تأكد من توصيل كابل OTG وتشغيل الطابعة.");
            return;
        }

        final UsbDevice selectedDevice = target;
        if (usbManager.hasPermission(selectedDevice)) {
            openUsbConnectionAsync(selectedDevice, call);
            return;
        }

        Context ctx = getContext();
        BroadcastReceiver usbPermReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!ACTION_USB_PERMISSION.equals(intent.getAction())) return;
                try {
                    ctx.unregisterReceiver(this);
                } catch (Exception ignored) {}
                boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
                if (granted) {
                    openUsbConnectionAsync(selectedDevice, call);
                } else {
                    call.reject("تم رفض صلاحية الوصول إلى طابعة USB.");
                }
            }
        };

        IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
        ContextCompat.registerReceiver(ctx, usbPermReceiver, filter, ContextCompat.RECEIVER_EXPORTED);

        Intent permIntent = new Intent(ACTION_USB_PERMISSION);
        permIntent.setPackage(ctx.getPackageName());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getBroadcast(ctx, 0, permIntent, flags);
        usbManager.requestPermission(selectedDevice, pendingIntent);
    }

    private void openUsbConnectionAsync(UsbDevice target, PluginCall call) {
        new Thread(() -> {
            try {
                if (!openUsbDeviceSync(target)) {
                    call.reject("تعذر فتح واجهة الاتصال بطابعة USB أو العثور على منفذ الطباعة (Bulk OUT).");
                    return;
                }
                String name = null;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    name = target.getProductName();
                }
                if (name == null || name.trim().isEmpty()) {
                    name = "طابعة USB حرارية";
                }
                connectedDeviceName = name;
                connectedDeviceAddress = "USB:" + target.getDeviceId();

                SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit()
                        .putString(KEY_SAVED_NAME, name)
                        .putString(KEY_CONN_TYPE, "usb")
                        .putInt(KEY_SAVED_USB_ID, target.getDeviceId())
                        .apply();

                writeToActivePrinter(new byte[]{0x1B, 0x40});

                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("deviceName", name);
                ret.put("deviceId", target.getDeviceId());
                ret.put("connectionType", "usb");
                call.resolve(ret);
            } catch (Exception e) {
                Log.e(TAG, "USB open failed", e);
                call.reject("فشل الاتصال بطابعة USB: " + e.getMessage());
            }
        }).start();
    }

    private boolean openUsbDeviceSync(UsbDevice target) {
        UsbManager usbManager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        if (usbManager == null || target == null || !usbManager.hasPermission(target)) return false;

        UsbInterface chosenIntf = null;
        UsbEndpoint chosenOut = null;

        // First pass: USB printer class interface
        for (int i = 0; i < target.getInterfaceCount(); i++) {
            UsbInterface intf = target.getInterface(i);
            if (intf.getInterfaceClass() == UsbConstants.USB_CLASS_PRINTER) {
                for (int e = 0; e < intf.getEndpointCount(); e++) {
                    UsbEndpoint ep = intf.getEndpoint(e);
                    if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.getDirection() == UsbConstants.USB_DIR_OUT) {
                        chosenIntf = intf;
                        chosenOut = ep;
                        break;
                    }
                }
            }
            if (chosenOut != null) break;
        }

        // Second pass: any bulk OUT interface
        if (chosenOut == null) {
            for (int i = 0; i < target.getInterfaceCount(); i++) {
                UsbInterface intf = target.getInterface(i);
                for (int e = 0; e < intf.getEndpointCount(); e++) {
                    UsbEndpoint ep = intf.getEndpoint(e);
                    if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.getDirection() == UsbConstants.USB_DIR_OUT) {
                        chosenIntf = intf;
                        chosenOut = ep;
                        break;
                    }
                }
                if (chosenOut != null) break;
            }
        }

        if (chosenIntf == null || chosenOut == null) return false;

        closeConnection();
        UsbDeviceConnection conn = usbManager.openDevice(target);
        if (conn == null || !conn.claimInterface(chosenIntf, true)) {
            if (conn != null) conn.close();
            return false;
        }

        usbDevice = target;
        usbInterface = chosenIntf;
        usbOutEndpoint = chosenOut;
        usbConnection = conn;
        activeConnectionType = "usb";
        return true;
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeConnection();
        JSObject ret = new JSObject();
        ret.put("success", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void isConnected(PluginCall call) {
        boolean btConnected = "bluetooth".equals(activeConnectionType) && bluetoothSocket != null && bluetoothSocket.isConnected();
        boolean usbConnected = "usb".equals(activeConnectionType) && usbConnection != null && usbOutEndpoint != null;
        JSObject ret = new JSObject();
        ret.put("connected", btConnected || usbConnected);
        ret.put("deviceName", connectedDeviceName);
        ret.put("address", connectedDeviceAddress);
        ret.put("connectionType", activeConnectionType);
        call.resolve(ret);
    }

    @PluginMethod
    public void getSavedPrinter(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String mac = prefs.getString(KEY_SAVED_MAC, null);
        String name = prefs.getString(KEY_SAVED_NAME, null);
        String connType = prefs.getString(KEY_CONN_TYPE, "bluetooth");

        JSObject ret = new JSObject();
        ret.put("hasSaved", mac != null || "usb".equals(connType));
        ret.put("address", mac);
        ret.put("name", name);
        ret.put("connectionType", connType);
        call.resolve(ret);
    }

    @PluginMethod
    public void printTestReceipt(PluginCall call) {
        String centerName = call.getString("centerName", "الصادق");
        new Thread(() -> {
            try {
                if (!ensureConnected(call)) {
                    return;
                }

                Bitmap testBitmap = EscPosRasterHelper.createTestReceiptBitmap(centerName);
                byte[] rasterBytes = EscPosRasterHelper.bitmapToEscPosRaster(testBitmap);

                writeToActivePrinter(rasterBytes);

                JSObject ret = new JSObject();
                ret.put("success", true);
                call.resolve(ret);
            } catch (Exception e) {
                Log.e(TAG, "Failed to print test receipt", e);
                call.reject("فشل إرسال تذكرة الاختبار إلى الطابعة: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void printInvoice(PluginCall call) {
        JSObject invoiceData = call.getObject("invoice");
        if (invoiceData == null) {
            call.reject("بيانات الفاتورة مفقودة");
            return;
        }

        String centerName = call.getString("centerName", "الصادق");
        String centerAddress = call.getString("centerAddress", "");
        String centerPhone = call.getString("centerPhone", "");

        new Thread(() -> {
            try {
                if (!ensureConnected(call)) {
                    return;
                }

                JSONObject invoiceJson = new JSONObject(invoiceData.toString());

                Bitmap invoiceBitmap = EscPosRasterHelper.createInvoiceReceiptBitmap(
                        invoiceJson,
                        centerName,
                        centerAddress,
                        centerPhone
                );

                byte[] rasterBytes = EscPosRasterHelper.bitmapToEscPosRaster(invoiceBitmap);

                writeToActivePrinter(rasterBytes);

                JSObject ret = new JSObject();
                ret.put("success", true);
                call.resolve(ret);
            } catch (Exception e) {
                Log.e(TAG, "Failed to print invoice", e);
                call.reject("فشل إرسال الفاتورة للطابعة الحرارية: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void printRaw(PluginCall call) {
        String base64Data = call.getString("data");
        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("البيانات فارغة");
            return;
        }

        new Thread(() -> {
            try {
                if (!ensureConnected(call)) {
                    return;
                }

                byte[] data = Base64.decode(base64Data, Base64.DEFAULT);
                writeToActivePrinter(data);

                JSObject ret = new JSObject();
                ret.put("success", true);
                call.resolve(ret);
            } catch (Exception e) {
                Log.e(TAG, "Failed to print raw data", e);
                call.reject("فشل طباعة البيانات الخام: " + e.getMessage());
            }
        }).start();
    }

    private synchronized void writeToActivePrinter(byte[] data) throws IOException {
        if ("usb".equals(activeConnectionType) && usbConnection != null && usbOutEndpoint != null) {
            int maxChunk = 8192;
            int offset = 0;
            while (offset < data.length) {
                int len = Math.min(maxChunk, data.length - offset);
                byte[] chunk = new byte[len];
                System.arraycopy(data, offset, chunk, 0, len);
                int transferred = usbConnection.bulkTransfer(usbOutEndpoint, chunk, len, 5000);
                if (transferred < 0) {
                    throw new IOException("فشل إرسال البيانات عبر كابل USB (bulkTransfer = " + transferred + ")");
                }
                offset += len;
            }
            return;
        }

        if (outputStream != null) {
            int maxChunk = 4096;
            int offset = 0;
            while (offset < data.length) {
                int len = Math.min(maxChunk, data.length - offset);
                outputStream.write(data, offset, len);
                outputStream.flush();
                offset += len;
            }
            return;
        }

        throw new IOException("لا يوجد قناة اتصال مفتوحة مع الطابعة.");
    }

    private synchronized boolean ensureConnected(PluginCall call) {
        if ("usb".equals(activeConnectionType) && usbConnection != null && usbOutEndpoint != null) {
            return true;
        }
        if ("bluetooth".equals(activeConnectionType) && bluetoothSocket != null && bluetoothSocket.isConnected() && outputStream != null) {
            return true;
        }

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String savedType = prefs.getString(KEY_CONN_TYPE, "bluetooth");

        // Try USB auto-reconnect if last used was USB and has permission
        if ("usb".equals(savedType)) {
            UsbManager usbManager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
            int savedUsbId = prefs.getInt(KEY_SAVED_USB_ID, -1);
            if (usbManager != null && usbManager.getDeviceList() != null) {
                for (UsbDevice dev : usbManager.getDeviceList().values()) {
                    if ((savedUsbId != -1 && dev.getDeviceId() == savedUsbId) || hasPrinterOrBulkOutInterface(dev)) {
                        if (usbManager.hasPermission(dev) && openUsbDeviceSync(dev)) {
                            connectedDeviceAddress = "USB:" + dev.getDeviceId();
                            return true;
                        }
                    }
                }
            }
        }

        String savedMac = prefs.getString(KEY_SAVED_MAC, null);
        if (savedMac == null) {
            call.reject("الطابعة غير متصلة. يرجى اختيار طابعة (بلوتوث أو USB OTG) والاتصال بها من إعدادات الطابعة.");
            return false;
        }

        BluetoothAdapter adapter = getAdapter();
        if (adapter == null || !adapter.isEnabled()) {
            call.reject("البلوتوث غير مفعّل");
            return false;
        }
        if (!hasConnectPermission()) {
            call.reject("يرجى منح صلاحية البلوتوث للتطبيق من إعدادات الطابعة أولاً.");
            return false;
        }

        try {
            closeConnection();
            adapter.cancelDiscovery();
            BluetoothDevice device = adapter.getRemoteDevice(savedMac);
            bluetoothSocket = device.createRfcommSocketToServiceRecord(SPP_UUID);
            bluetoothSocket.connect();
            outputStream = bluetoothSocket.getOutputStream();
            activeConnectionType = "bluetooth";
            connectedDeviceName = device.getName();
            connectedDeviceAddress = savedMac;
            return true;
        } catch (Exception e) {
            Log.e(TAG, "Automatic reconnection failed", e);
            call.reject("انقطع الاتصال بالطابعة (" + savedMac + ")، يرجى إعادة الاتصال بها.");
            return false;
        }
    }

    private synchronized void closeConnection() {
        try {
            if (outputStream != null) {
                outputStream.close();
            }
        } catch (Exception ignored) {}
        try {
            if (bluetoothSocket != null) {
                bluetoothSocket.close();
            }
        } catch (Exception ignored) {}
        try {
            if (usbConnection != null) {
                if (usbInterface != null) {
                    usbConnection.releaseInterface(usbInterface);
                }
                usbConnection.close();
            }
        } catch (Exception ignored) {}

        outputStream = null;
        bluetoothSocket = null;
        usbDevice = null;
        usbInterface = null;
        usbOutEndpoint = null;
        usbConnection = null;
        activeConnectionType = null;
    }
}
