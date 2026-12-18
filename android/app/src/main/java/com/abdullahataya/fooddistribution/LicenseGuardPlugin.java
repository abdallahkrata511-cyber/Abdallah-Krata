package com.abdullahataya.fooddistribution;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.MediaDrm;
import android.os.Build;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;

/**
 * LicenseGuardPlugin
 * Isolates Al-Sadiq trial clock & permanent license certificate away from the accounting SQLite DB
 * and backup JSON exports.
 *
 * Uses Android SSAID (Settings.Secure.ANDROID_ID) as primary persistent device ID (survives uninstall
 * & reinstall for the same signed APK on Android 8+) plus Widevine MediaDrm unique hardware token
 * (survives app storage wipes for server-side trial de-duplication).
 */
@CapacitorPlugin(name = "LicenseGuard")
public class LicenseGuardPlugin extends Plugin {

    private static final String PREFS_NAME = "AlSadiqLicenseGuardPrefs";
    private static final String KEY_TRIAL_STARTED_AT = "trial_started_at";
    private static final String KEY_LAST_SEEN_AT = "last_seen_at";
    private static final String KEY_TRIAL_VERIFIED_BY_SERVER = "trial_verified_by_server";
    private static final String KEY_LICENSE_CERT_JSON = "license_cert_json";
    private static final String KEY_FALLBACK_SALT = "installation_salt_v1";
    private static final String KEYSTORE_ALIAS = "alsadiq_device_identity_v1";
    private static final long CLOCK_ROLLBACK_TOLERANCE_MS = 60L * 60L * 1000L;

    // Standard Widevine DRM UUID
    private static final UUID WIDEVINE_UUID = new UUID(-0x121074568629b532L, -0x5c37d8232ae2de13L);

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private String getHardwareToken() {
        MediaDrm drm = null;
        try {
            if (!MediaDrm.isCryptoSchemeSupported(WIDEVINE_UUID)) {
                return "";
            }
            drm = new MediaDrm(WIDEVINE_UUID);
            byte[] widevineId = drm.getPropertyByteArray(MediaDrm.PROPERTY_DEVICE_UNIQUE_ID);
            if (widevineId == null || widevineId.length == 0) {
                return "";
            }
            String b64 = Base64.encodeToString(widevineId, Base64.NO_WRAP);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(("alsadiq-drm-v1:" + b64).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 12 && i < hash.length; i++) {
                hex.append(String.format("%02X", hash[i] & 0xFF));
            }
            return "HWD-" + hex.toString();
        } catch (Throwable ignored) {
            return "";
        } finally {
            if (drm != null) {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        drm.close();
                    } else {
                        drm.release();
                    }
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private String getOrCreateDeviceId() {
        byte[] material = null;

        // 1. Primary: Android SSAID (Settings.Secure.ANDROID_ID) - persists across uninstall/reinstall
        // for the same signed APK on Android 8+ without requiring sensitive phone permissions.
        try {
            String androidId = Settings.Secure.getString(
                getContext().getContentResolver(),
                Settings.Secure.ANDROID_ID
            );
            if (androidId != null) {
                String cleanId = androidId.trim().toLowerCase();
                if (cleanId.length() >= 8 && !"9774d56d682e549c".equals(cleanId)) {
                    material = ("alsadiq-ssaid-v1:" + cleanId).getBytes(StandardCharsets.UTF_8);
                }
            }
        } catch (Throwable ignored) {
            material = null;
        }

        // 2. Fallback: AndroidKeyStore non-PII asymmetric public key material
        if (material == null) {
            try {
                KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
                keyStore.load(null);

                if (!keyStore.containsAlias(KEYSTORE_ALIAS)) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        try {
                            KeyPairGenerator kpg = KeyPairGenerator.getInstance(
                                KeyProperties.KEY_ALGORITHM_EC,
                                "AndroidKeyStore"
                            );
                            KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                                KEYSTORE_ALIAS,
                                KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY
                            )
                                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                                .setDigests(KeyProperties.DIGEST_SHA256)
                                .build();
                            kpg.initialize(spec);
                            kpg.generateKeyPair();
                        } catch (Exception ecEx) {
                            KeyPairGenerator kpg = KeyPairGenerator.getInstance(
                                KeyProperties.KEY_ALGORITHM_RSA,
                                "AndroidKeyStore"
                            );
                            KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                                KEYSTORE_ALIAS,
                                KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY
                            )
                                .setKeySize(2048)
                                .setDigests(KeyProperties.DIGEST_SHA256)
                                .build();
                            kpg.initialize(spec);
                            kpg.generateKeyPair();
                        }
                    }
                }

                if (keyStore.containsAlias(KEYSTORE_ALIAS)) {
                    java.security.cert.Certificate cert = keyStore.getCertificate(KEYSTORE_ALIAS);
                    if (cert != null) {
                        PublicKey pub = cert.getPublicKey();
                        if (pub != null) {
                            material = pub.getEncoded();
                        }
                    }
                }
            } catch (Exception ignored) {
                material = null;
            }
        }

        // 3. Last-resort fallback: random UUID salt
        if (material == null || material.length == 0) {
            SharedPreferences prefs = getPrefs();
            String salt = prefs.getString(KEY_FALLBACK_SALT, null);
            if (salt == null || salt.trim().isEmpty()) {
                salt = UUID.randomUUID().toString();
                prefs.edit().putString(KEY_FALLBACK_SALT, salt).apply();
            }
            material = ("alsadiq-device:" + salt).getBytes(StandardCharsets.UTF_8);
        }

        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(material);
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 8 && i < hash.length; i++) {
                hex.append(String.format("%02X", hash[i] & 0xFF));
            }
            String h = hex.toString();
            if (h.length() >= 16) {
                return "ASQ-" + h.substring(0, 4) + "-" + h.substring(4, 8) + "-" + h.substring(8, 12) + "-" + h.substring(12, 16);
            }
        } catch (Exception ignored) {
        }

        return "ASQ-0000-0000-0000-0001";
    }

    @PluginMethod
    public void getState(PluginCall call) {
        SharedPreferences prefs = getPrefs();
        long now = System.currentTimeMillis();

        long trialStartedAt = prefs.getLong(KEY_TRIAL_STARTED_AT, 0L);
        long lastSeenAt = prefs.getLong(KEY_LAST_SEEN_AT, 0L);
        boolean trialVerifiedByServer = prefs.getBoolean(KEY_TRIAL_VERIFIED_BY_SERVER, false);

        SharedPreferences.Editor editor = prefs.edit();
        boolean dirty = false;

        if (trialStartedAt <= 0L) {
            trialStartedAt = now;
            editor.putLong(KEY_TRIAL_STARTED_AT, trialStartedAt);
            dirty = true;
        }

        boolean clockTampered = false;
        if (lastSeenAt > 0L && (now + CLOCK_ROLLBACK_TOLERANCE_MS) < lastSeenAt) {
            clockTampered = true;
        } else if (now > lastSeenAt) {
            lastSeenAt = now;
            editor.putLong(KEY_LAST_SEEN_AT, lastSeenAt);
            dirty = true;
        }

        if (dirty) {
            editor.apply();
        }

        String certJson = prefs.getString(KEY_LICENSE_CERT_JSON, "");
        String deviceId = getOrCreateDeviceId();
        String hardwareToken = getHardwareToken();

        JSObject ret = new JSObject();
        ret.put("deviceId", deviceId);
        ret.put("hardwareToken", hardwareToken);
        ret.put("trialStartedAt", trialStartedAt);
        ret.put("lastSeenAt", lastSeenAt);
        ret.put("now", now);
        ret.put("clockTampered", clockTampered);
        ret.put("trialVerifiedByServer", trialVerifiedByServer);
        ret.put("licenseCertJson", certJson != null ? certJson : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void saveTrialSync(PluginCall call) {
        Long serverTrialStartedAtObj = call.getLong("serverTrialStartedAt", 0L);
        Long serverNowObj = call.getLong("serverNow", 0L);
        long serverTrialStartedAt = serverTrialStartedAtObj != null ? serverTrialStartedAtObj : 0L;
        long serverNow = serverNowObj != null ? serverNowObj : System.currentTimeMillis();

        SharedPreferences prefs = getPrefs();
        long localTrialStartedAt = prefs.getLong(KEY_TRIAL_STARTED_AT, 0L);
        long lastSeenAt = prefs.getLong(KEY_LAST_SEEN_AT, 0L);

        SharedPreferences.Editor editor = prefs.edit();
        if (serverTrialStartedAt > 0L) {
            long authoritativeStart = (localTrialStartedAt > 0L && localTrialStartedAt < serverTrialStartedAt)
                ? localTrialStartedAt
                : serverTrialStartedAt;
            editor.putLong(KEY_TRIAL_STARTED_AT, authoritativeStart);
            editor.putBoolean(KEY_TRIAL_VERIFIED_BY_SERVER, true);
        }
        if (serverNow > lastSeenAt) {
            editor.putLong(KEY_LAST_SEEN_AT, serverNow);
        }
        editor.apply();

        JSObject ret = new JSObject();
        ret.put("saved", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void saveLicenseCertificate(PluginCall call) {
        String certJson = call.getString("certJson", "");
        if (certJson == null || certJson.trim().isEmpty()) {
            call.reject("Empty certificate JSON");
            return;
        }

        SharedPreferences prefs = getPrefs();
        long now = System.currentTimeMillis();
        long lastSeenAt = prefs.getLong(KEY_LAST_SEEN_AT, 0L);
        SharedPreferences.Editor editor = prefs.edit();
        editor.putString(KEY_LICENSE_CERT_JSON, certJson.trim());
        if (now > lastSeenAt) {
            editor.putLong(KEY_LAST_SEEN_AT, now);
        }
        editor.apply();

        JSObject ret = new JSObject();
        ret.put("saved", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearLicenseCertificate(PluginCall call) {
        SharedPreferences prefs = getPrefs();
        prefs.edit().remove(KEY_LICENSE_CERT_JSON).apply();
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }
}
