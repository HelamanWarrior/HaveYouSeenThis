package com.haveyouseenthis.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

import org.json.JSONObject;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * The phone app: opens the HaveYouSeenThis website and adds what a web page can't:
 * a Share-menu entry, a QR scanner and one-tap paste.
 */
public class MainActivity extends Activity {

    private static final int BG = Color.parseColor("#1b0b16");
    private final Handler ui = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private WebView web;
    private String pendingShare;     // link shared before the site address was set
    private boolean fromShare;       // opened from another app's Share menu

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        prefs = getSharedPreferences("hyst", MODE_PRIVATE);
        String shared = sharedText(getIntent());
        fromShare = shared != null;
        String site = prefs.getString("site", null);
        if (site == null) {
            pendingShare = shared;
            showSetup(null);
        } else {
            showWeb(withShare(site, shared));
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String shared = sharedText(intent);
        if (shared == null) return;
        fromShare = true;
        if (web != null) web.loadUrl(withShare(siteUrl(), shared));
        else pendingShare = shared;
    }

    private static String sharedText(Intent i) {
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction())) return null;
        String t = i.getStringExtra(Intent.EXTRA_TEXT);
        if (t == null) t = i.getStringExtra(Intent.EXTRA_SUBJECT);
        return t;
    }

    private static String withShare(String site, String text) {
        if (text == null) return site;
        return site + (site.contains("?") ? "&" : "?") + "text=" + Uri.encode(text);
    }

    private String siteUrl() {
        return prefs.getString("site", getString(R.string.default_site_url));
    }

    // ---------- First-run screen: which website to open ----------

    private void showSetup(String error) {
        destroyWeb();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setBackgroundColor(BG);
        int pad = dp(24);
        box.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("HaveYouSeenThis");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30);
        box.addView(title);

        TextView msg = new TextView(this);
        msg.setText(error != null ? error : "Address of your HaveYouSeenThis website:");
        msg.setTextColor(error != null ? Color.parseColor("#ff8fa3") : Color.parseColor("#cfa9b9"));
        msg.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        msg.setPadding(0, dp(12), 0, dp(8));
        box.addView(msg);

        final EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setImeOptions(EditorInfo.IME_ACTION_GO);
        input.setText(siteUrl());
        input.setTextColor(Color.WHITE);
        box.addView(input, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        Button go = new Button(this);
        go.setText("Save");
        go.setOnClickListener(v -> save(input.getText().toString()));
        input.setOnEditorActionListener((v, actionId, event) -> {
            save(input.getText().toString());
            return true;
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(12);
        box.addView(go, lp);
        setContentView(box);
    }

    private void save(String raw) {
        String url = normalize(raw);
        if (url == null) {
            Toast.makeText(this, "That isn't a web address", Toast.LENGTH_SHORT).show();
            return;
        }
        prefs.edit().putString("site", url).apply();
        String shared = pendingShare;
        pendingShare = null;
        showWeb(withShare(url, shared));
    }

    static String normalize(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) return null;
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "https://" + s;
        Uri u = Uri.parse(s);
        if (u.getHost() == null || u.getHost().isEmpty()) return null;
        String path = u.getPath();
        if ((path == null || path.isEmpty()) && u.getQuery() == null) s = s + "/";
        return s;
    }

    // ---------- The website ----------

    private void showWeb(final String url) {
        destroyWeb();
        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(false);
        s.setUserAgentString(s.getUserAgentString() + " HaveYouSeenThisApp/1.0");
        CookieManager.getInstance().setAcceptCookie(true);

        final String host = Uri.parse(url).getHost();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                String h = target.getHost();
                if (h != null && h.equalsIgnoreCase(host)) return false;
                // Links to reels open in their own app or the browser
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, target));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    final String why = String.valueOf(error.getDescription());
                    ui.post(() -> showSetup("Couldn't open the website (" + why + "). Check the address and your internet."));
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "HystApp");
        setContentView(web);
        web.loadUrl(url);
    }

    private void destroyWeb() {
        if (web == null) return;
        ViewGroup parent = (ViewGroup) web.getParent();
        if (parent != null) parent.removeView(web);
        web.destroy();
        web = null;
    }

    private void callJs(String fn, String arg) {
        if (web == null) return;
        web.evaluateJavascript("window." + fn + " && window." + fn + "(" + JSONObject.quote(arg == null ? "" : arg) + ")", null);
    }

    /** Called from the web page as window.HystApp.* */
    private class Bridge {
        @JavascriptInterface
        public String clipboard() {
            final String[] out = {""};
            final CountDownLatch done = new CountDownLatch(1);
            ui.post(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                    ClipData clip = cm == null ? null : cm.getPrimaryClip();
                    if (clip != null && clip.getItemCount() > 0) {
                        CharSequence t = clip.getItemAt(0).coerceToText(MainActivity.this);
                        if (t != null) out[0] = t.toString();
                    }
                } catch (Exception ignored) {
                }
                done.countDown();
            });
            try {
                done.await(2, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {
            }
            return out[0];
        }

        @JavascriptInterface
        public void scan() {
            ui.post(() -> GmsBarcodeScanning.getClient(MainActivity.this)
                    .startScan()
                    .addOnSuccessListener(code -> callJs("__hystScanned", code.getRawValue()))
                    .addOnFailureListener(e -> Toast.makeText(MainActivity.this,
                            "Couldn't start the scanner. Type the code instead.", Toast.LENGTH_SHORT).show()));
        }

        /** The shared reel reached the TV: go back to the app it came from. */
        @JavascriptInterface
        public void shareDone() {
            ui.post(() -> {
                if (!fromShare) return;
                fromShare = false;
                ui.postDelayed(() -> moveTaskToBack(true), 1200);
            });
        }

        @JavascriptInterface
        public void openSettings() {
            ui.post(() -> showSetup(null));
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null && prefs.getString("site", null) != null) {
            showWeb(siteUrl());
            return;
        }
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        destroyWeb();
        super.onDestroy();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
