package com.mobileshop.pos;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    private static final int LIGHT_BG = Color.parseColor("#F8FAFC");
    private static final int DARK_BG = Color.parseColor("#090D16");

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

        // 2. Native JS Bridge (WhatsApp / External URL Intent, OS Share Sheet, Theme System Bars)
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
        public void setDarkMode(boolean darkMode) {
            applySystemBarAppearance(darkMode);
        }
    }
}
