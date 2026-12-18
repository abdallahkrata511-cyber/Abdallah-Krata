package com.abdullahataya.fooddistribution;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ThermalPrinterPlugin.class);
        registerPlugin(LicenseGuardPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
