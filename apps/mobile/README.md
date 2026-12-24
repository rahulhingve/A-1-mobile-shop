# Android APK Packaging Notes (Capacitor 7)

When initializing the native Android wrapper (`npx cap add android`), ensure these standard permissions exist in `android/app/src/main/AndroidManifest.xml` for live camera barcode/QR IMEI scanning & flashlight torch control:

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.CAMERA" />
<uses-feature android:name="android.hardware.camera" android:required="false" />
<uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />
```

Because `capacitor.config.ts` serves the app over `androidScheme: 'https'`, Android WebView automatically enables `navigator.mediaDevices.getUserMedia` + hardware-accelerated `BarcodeDetector` for instant 1D/QR box scanning offline.
