package com.haveyouseenthis.tv;

import android.app.Activity;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.view.WindowManager;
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

/**
 * The TV app: a full-screen browser for the HaveYouSeenThis website in "TV mode".
 * It adds what a web page can't do on a TV: autoplay with sound, tapping
 * Instagram's player to start it, and TV-remote buttons.
 */
public class MainActivity extends Activity {

    private static final int BG = Color.parseColor("#1b0b16");
    private final Handler ui = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private WebView web;
    private long lastBack;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("hyst", MODE_PRIVATE);
        String site = prefs.getString("site", null);
        if (site == null) showSetup(null);
        else showWeb(site);
    }

    private String siteUrl() {
        return prefs.getString("site", getString(R.string.default_site_url));
    }

    // ---------- First-run screen: which website to open ----------

    private void showSetup(String error) {
        destroyWeb();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(BG);
        int pad = dp(48);
        box.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("HaveYouSeenThis");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 36);
        box.addView(title);

        TextView msg = new TextView(this);
        msg.setText(error != null ? error : "Address of your HaveYouSeenThis website:");
        msg.setTextColor(error != null ? Color.parseColor("#ff8fa3") : Color.parseColor("#cfa9b9"));
        msg.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        msg.setPadding(0, dp(16), 0, dp(12));
        box.addView(msg);

        final EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setImeOptions(EditorInfo.IME_ACTION_GO);
        input.setText(siteUrl());
        input.setTextColor(Color.WHITE);
        input.setMinWidth(dp(520));
        box.addView(input);

        Button go = new Button(this);
        go.setText("Start");
        go.setOnClickListener(v -> save(input.getText().toString()));
        input.setOnEditorActionListener((v, actionId, event) -> {
            save(input.getText().toString());
            return true;
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(16);
        box.addView(go, lp);

        setContentView(box);
        go.requestFocus();
    }

    private void save(String raw) {
        String url = normalize(raw);
        if (url == null) {
            Toast.makeText(this, "That isn't a web address", Toast.LENGTH_SHORT).show();
            return;
        }
        prefs.edit().putString("site", url).apply();
        showWeb(url);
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

    private void showWeb(final String site) {
        destroyWeb();
        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);   // let reels play with sound
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setUserAgentString(s.getUserAgentString() + " HaveYouSeenThisTV/1.0");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        final String host = Uri.parse(site).getHost();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                String h = request.getUrl().getHost();
                // Stay on our site: a tap inside a player must not navigate the whole screen away.
                return h == null || !h.equalsIgnoreCase(host);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    final String why = String.valueOf(error.getDescription());
                    ui.post(() -> showSetup("Couldn't open " + site + " (" + why + "). Check the address and the internet connection."));
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "HystTV");
        setContentView(web);
        web.loadUrl(site);
        web.requestFocus();
    }

    private void destroyWeb() {
        if (web == null) return;
        ViewGroup parent = (ViewGroup) web.getParent();
        if (parent != null) parent.removeView(web);
        web.destroy();
        web = null;
    }

    /** Called from the web page as window.HystTV.* */
    private class Bridge {
        @JavascriptInterface
        public void tap(final float x, final float y) {
            ui.post(() -> tapAt(x, y));
        }

        @JavascriptInterface
        public void openSettings() {
            ui.post(() -> showSetup(null));
        }

        @JavascriptInterface
        public String version() {
            return "1";
        }
    }

    /** A real touch on the WebView, which starts Instagram's player inside its frame. */
    private void tapAt(float x, float y) {
        if (web == null) return;
        long t = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(t, t, MotionEvent.ACTION_DOWN, x, y, 0);
        MotionEvent up = MotionEvent.obtain(t, t + 80, MotionEvent.ACTION_UP, x, y, 0);
        down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        web.dispatchTouchEvent(down);
        web.dispatchTouchEvent(up);
        down.recycle();
        up.recycle();
        web.requestFocus();
    }

    // ---------- TV remote ----------

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        if (web != null) {
            String cmd = null;
            switch (e.getKeyCode()) {
                case KeyEvent.KEYCODE_DPAD_RIGHT:
                case KeyEvent.KEYCODE_MEDIA_NEXT:
                case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                case KeyEvent.KEYCODE_CHANNEL_UP:
                    cmd = "next";
                    break;
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                case KeyEvent.KEYCODE_MEDIA_PLAY:
                case KeyEvent.KEYCODE_MEDIA_PAUSE:
                    cmd = "pause";
                    break;
                case KeyEvent.KEYCODE_MENU:
                case KeyEvent.KEYCODE_SETTINGS:
                    cmd = "settings";
                    break;
                default:
                    break;
            }
            if (cmd != null) {
                if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
                    if (cmd.equals("settings")) showSetup(null);
                    else web.evaluateJavascript("window.__hystKey && window.__hystKey('" + cmd + "')", null);
                }
                return true;
            }
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) {
            // on the address screen: go back to the room if one was set up
            if (prefs.getString("site", null) != null) showWeb(siteUrl());
            else super.onBackPressed();
            return;
        }
        long now = SystemClock.uptimeMillis();
        if (now - lastBack < 2000) {
            super.onBackPressed();
            return;
        }
        lastBack = now;
        Toast.makeText(this, "Press Back again to close HaveYouSeenThis", Toast.LENGTH_SHORT).show();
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
