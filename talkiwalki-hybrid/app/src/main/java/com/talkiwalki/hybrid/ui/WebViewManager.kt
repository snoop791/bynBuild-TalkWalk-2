package com.talkiwalki.hybrid.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.view.ViewGroup
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import com.talkiwalki.hybrid.BuildConfig
import com.talkiwalki.hybrid.core.Diagnostics
import com.talkiwalki.hybrid.security.PermissionCallback
import com.talkiwalki.hybrid.security.PermissionGroup
import com.talkiwalki.hybrid.security.PermissionManager

/** Hooks the activity provides to the WebView layer. */
interface WebViewHost {
    fun onWebViewCrashed()
}

/**
 * Creates the locked-down WebView:
 * - the UI is loaded only from packaged assets via WebViewAssetLoader (https://appassets.androidplatform.net),
 * - no file/content access, no mixed content, no navigation to other origins,
 * - microphone access is granted to the app's own origin only (needed for WebRTC in online mode),
 * - a single JS interface named `TalkiNative` is added.
 */
class WebViewManager(
    private val context: Context,
    private val diagnostics: Diagnostics,
    private val permissions: PermissionManager,
    private val host: WebViewHost
) {
    private val assetLoader: WebViewAssetLoader = WebViewAssetLoader.Builder()
        .setDomain(APP_HOST)
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()

    @SuppressLint("SetJavaScriptEnabled")
    fun create(bridge: NativeBridge): WebView {
        val webView = WebView(context)
        webView.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        webView.setBackgroundColor(Color.parseColor("#0B1020"))
        val s: WebSettings = webView.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.mediaPlaybackRequiresUserGesture = false
        s.setSupportMultipleWindows(false)
        s.setGeolocationEnabled(false)
        s.javaScriptCanOpenWindowsAutomatically = false
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val allowed: Boolean = request.url.host == APP_HOST && request.url.scheme == "https"
                if (!allowed) diagnostics.warn("WebView", "Blocked navigation to foreign origin")
                return !allowed
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                diagnostics.error("WebView", "Render process gone (crash=${detail.didCrash()})")
                host.onWebViewCrashed()
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val trustedOrigin: Boolean = request.origin.host == APP_HOST && request.origin.scheme == "https"
                val wantsOnlyAudio: Boolean = request.resources.all { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
                if (!trustedOrigin || !wantsOnlyAudio) {
                    request.deny()
                    return
                }
                permissions.request(PermissionGroup.AUDIO, PermissionCallback { _: PermissionGroup, granted: Boolean ->
                    if (granted) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        request.deny()
                    }
                })
            }
        }

        webView.addJavascriptInterface(bridge, "TalkiNative")
        return webView
    }

    fun load(webView: WebView) {
        webView.loadUrl(START_URL)
    }

    fun destroy(webView: WebView) {
        webView.removeJavascriptInterface("TalkiNative")
        webView.stopLoading()
        webView.destroy()
    }

    @Suppress("unused")
    private fun isAppUri(uri: Uri): Boolean = uri.host == APP_HOST

    companion object {
        const val APP_HOST: String = "appassets.androidplatform.net"
        const val START_URL: String = "https://appassets.androidplatform.net/assets/index.html"
    }
}
