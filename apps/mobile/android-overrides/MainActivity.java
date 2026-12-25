package com.mobileshop.pos;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.Settings;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends BridgeActivity {
    private static final int LIGHT_BG = Color.parseColor("#F8FAFC");
    private static final int DARK_BG = Color.parseColor("#090D16");
    private static final String ALLOWED_UPDATE_PREFIX =
        "https://github.com/rahulhingve/A-1-mobile-shop/releases/download/";

    private volatile File pendingApkFile = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 1. Android 15+ Edge-to-Edge Safe-Area Protection (status bar, notch cutout, gesture nav, IME)
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        final View rootContent = findViewById(android.R.id.content);
        if (rootContent != null) {
            rootContent.setBackgroundColor(LIGHT_BG);
            ViewCompat.setOnApplyWindowInsetsListener(rootContent, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                        | WindowInsetsCompat.Type.displayCutout()
                        | WindowInsetsCompat.Type.ime()
                );
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(rootContent);
        }
        applySystemBarAppearance(false);

        // 2. Native JS Bridge (WhatsApp / External Intent, Print/Save PDF, In-App APK Updater, Theme Bars)
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.addJavascriptInterface(new AndroidNativeBridge(), "AndroidNative");
            webView.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri uri = request != null ? request.getUrl() : null;
                    if (uri != null && isExternalShareUri(uri)) {
                        launchExternalUri(uri);
                        return true;
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }
            });
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        // If user just returned from Android's "Allow installing from this source" screen, resume install!
        File apk = pendingApkFile;
        if (apk != null && apk.exists()) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                pendingApkFile = null;
                launchApkInstaller(apk);
            }
        }
    }

    private boolean isExternalShareUri(Uri uri) {
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
        String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
        if ("whatsapp".equals(scheme) || "tel".equals(scheme) || "mailto".equals(scheme)) {
            return true;
        }
        return ("https".equals(scheme) || "http".equals(scheme))
            && ("wa.me".equals(host) || "api.whatsapp.com".equals(host) || "chat.whatsapp.com".equals(host));
    }

    private boolean launchExternalUri(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (ActivityNotFoundException ignored) {
            return false;
        }
    }

    private void emitUpdateProgress(int percent, String stage, String detail) {
        runOnUiThread(() -> {
            if (bridge == null || bridge.getWebView() == null) return;
            String safeStage = stage.replace("'", "");
            String safeDetail = detail != null ? detail.replace("\\", "\\\\").replace("'", "\\'") : "";
            String js = "window.__onPosUpdateProgress && window.__onPosUpdateProgress("
                + percent + ", '" + safeStage + "', '" + safeDetail + "');";
            bridge.getWebView().evaluateJavascript(js, null);
        });
    }

    private boolean isValidZipApk(File file) {
        if (!file.exists() || file.length() < 1024) return false;
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] magic = new byte[4];
            if (fis.read(magic) != 4) return false;
            return magic[0] == 0x50 && magic[1] == 0x4B && magic[2] == 0x03 && magic[3] == 0x04;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void launchApkInstaller(File apkFile) {
        runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                    pendingApkFile = apkFile;
                    emitUpdateProgress(100, "permission", "Enable Install Unknown Apps to complete update");
                    Intent settingsIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                    );
                    settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(settingsIntent);
                    return;
                }
                Uri apkUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apkFile);
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(installIntent);
                emitUpdateProgress(100, "installing", "Installer opened");
            } catch (Exception err) {
                emitUpdateProgress(0, "error", err.getMessage() != null ? err.getMessage() : "Install launch failed");
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void applySystemBarAppearance(boolean darkMode) {
        runOnUiThread(() -> {
            int bg = darkMode ? DARK_BG : LIGHT_BG;
            View root = findViewById(android.R.id.content);
            if (root != null) {
                root.setBackgroundColor(bg);
            }
            getWindow().setStatusBarColor(bg);
            getWindow().setNavigationBarColor(bg);
            WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!darkMode);
                controller.setAppearanceLightNavigationBars(!darkMode);
            }
        });
    }

    public final class AndroidNativeBridge {
        @JavascriptInterface
        public boolean openExternalUrl(String rawUrl) {
            if (rawUrl == null || rawUrl.isEmpty()) return false;
            String lower = rawUrl.toLowerCase();
            if (
                !lower.startsWith("https://")
                    && !lower.startsWith("http://")
                    && !lower.startsWith("whatsapp://")
                    && !lower.startsWith("tel:")
                    && !lower.startsWith("mailto:")
            ) {
                return false;
            }
            Uri uri = Uri.parse(rawUrl);
            runOnUiThread(() -> launchExternalUri(uri));
            return true;
        }

        @JavascriptInterface
        public boolean shareText(String title, String text) {
            if (text == null || text.isEmpty()) return false;
            runOnUiThread(() -> {
                Intent sendIntent = new Intent(Intent.ACTION_SEND);
                sendIntent.setType("text/plain");
                sendIntent.putExtra(Intent.EXTRA_SUBJECT, title != null ? title : "Mobile Shop POS");
                sendIntent.putExtra(Intent.EXTRA_TEXT, text);
                Intent chooser = Intent.createChooser(sendIntent, title != null ? title : "Share");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
            });
            return true;
        }

        @JavascriptInterface
        public boolean printDocument(String jobName, String paperSize) {
            runOnUiThread(() -> {
                if (bridge == null || bridge.getWebView() == null) return;
                WebView webView = bridge.getWebView();
                PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) return;

                String safeJob = (jobName != null && !jobName.trim().isEmpty())
                    ? jobName.replaceAll("[^A-Za-z0-9._ -]", "_")
                    : "Mobile-Shop-POS-Invoice";
                PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(safeJob);
                PrintAttributes.MediaSize media = "A5".equalsIgnoreCase(paperSize)
                    ? PrintAttributes.MediaSize.ISO_A5
                    : PrintAttributes.MediaSize.ISO_A4;
                PrintAttributes attrs = new PrintAttributes.Builder()
                    .setMediaSize(media)
                    .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                    .build();
                printManager.print(safeJob, adapter, attrs);
            });
            return true;
        }

        @JavascriptInterface
        public boolean downloadAndInstallApk(String apkUrl, String versionLabel) {
            if (apkUrl == null || !apkUrl.startsWith(ALLOWED_UPDATE_PREFIX) || !apkUrl.endsWith(".apk")) {
                emitUpdateProgress(0, "error", "Untrusted update download URL blocked");
                return false;
            }
            new Thread(() -> {
                HttpURLConnection conn = null;
                try {
                    emitUpdateProgress(5, "downloading", "Connecting...");
                    String currentUrl = apkUrl;
                    for (int hops = 0; hops < 6; hops++) {
                        conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        conn.setRequestProperty("User-Agent", "MobileShopPOS-AndroidUpdater");
                        int code = conn.getResponseCode();
                        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (loc == null || !loc.startsWith("https://")) {
                                throw new IllegalStateException("Invalid HTTPS redirect");
                            }
                            currentUrl = loc;
                            continue;
                        }
                        if (code != 200) {
                            throw new IllegalStateException("Download failed (HTTP " + code + ")");
                        }
                        break;
                    }

                    if (conn == null) throw new IllegalStateException("No connection");
                    long total = conn.getContentLengthLong();
                    String safeVer = (versionLabel != null ? versionLabel : "latest").replaceAll("[^A-Za-z0-9._-]", "");
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) dir = getCacheDir();
                    File outFile = new File(dir, "mobile-shop-pos-" + safeVer + ".apk");

                    try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(outFile)) {
                        byte[] buf = new byte[16384];
                        long readTotal = 0;
                        int lastPct = 5;
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                            readTotal += n;
                            if (total > 0) {
                                int pct = (int) Math.min(98, Math.max(5, (readTotal * 100L) / total));
                                if (pct >= lastPct + 3) {
                                    lastPct = pct;
                                    emitUpdateProgress(pct, "downloading", "Downloading update...");
                                }
                            }
                        }
                    }

                    if (!isValidZipApk(outFile)) {
                        outFile.delete();
                        throw new IllegalStateException("Downloaded APK integrity check failed");
                    }
                    emitUpdateProgress(99, "ready", "Opening Android installer...");
                    launchApkInstaller(outFile);
                } catch (Exception err) {
                    emitUpdateProgress(0, "error", err.getMessage() != null ? err.getMessage() : "Download failed");
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }).start();
            return true;
        }

        @JavascriptInterface
        public void setDarkMode(boolean darkMode) {
            applySystemBarAppearance(darkMode);
        }
    }
}
