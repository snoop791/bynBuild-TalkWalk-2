package com.talkiwalki.hybrid

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import com.talkiwalki.hybrid.security.PermissionManager
import com.talkiwalki.hybrid.ui.BridgeHost
import com.talkiwalki.hybrid.ui.NativeBridge
import com.talkiwalki.hybrid.ui.WebViewHost
import com.talkiwalki.hybrid.ui.WebViewManager
import org.json.JSONObject

class MainActivity : AppCompatActivity(), BridgeHost, WebViewHost {
    private lateinit var container: AppContainer
    private lateinit var permissionManager: PermissionManager
    private lateinit var webViewManager: WebViewManager
    private lateinit var bridge: NativeBridge
    private var webView: WebView? = null
    private var pageReady: Boolean = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        container = (application as TalkiApp).container
        permissionManager = PermissionManager(this, container.diagnostics)
        webViewManager = WebViewManager(this, container.diagnostics, permissionManager, this)
        bridge = NativeBridge(container, permissionManager, this)

        val view: WebView = webViewManager.create(bridge)
        webView = view
        setContentView(view)
        container.hub.attach(bridge)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (pageReady) {
                    container.hub.emit("nav.back", JSONObject())
                } else {
                    finish()
                }
            }
        })

        webViewManager.load(view)
        pageReady = true
    }

    override fun onStart() {
        super.onStart()
        container.online.start()
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
    }

    override fun onPause() {
        // Keep the page alive while a session is active so WebRTC audio continues in the background.
        if (!container.onlineSessionActive) webView?.onPause()
        super.onPause()
    }

    override fun onStop() {
        // Safety: never keep transmitting when the app is no longer visible.
        container.ptt.release("app-stopped")
        container.hub.emit("app.background", JSONObject())
        if (container.connections.activeTransportId == null && !container.onlineSessionActive) {
            container.online.stop()
        }
        super.onStop()
    }

    override fun onDestroy() {
        container.hub.attach(null)
        webView?.let { webViewManager.destroy(it) }
        webView = null
        if (isFinishing) container.shutdown()
        super.onDestroy()
    }

    // ---- BridgeHost ----

    override fun runOnUi(action: Runnable) {
        runOnUiThread(action)
    }

    override fun evaluateScript(script: String) {
        webView?.evaluateJavascript(script, null)
    }

    override fun exitApp() {
        finish()
    }

    // ---- WebViewHost ----

    override fun onWebViewCrashed() {
        runOnUiThread { recreate() }
    }
}
