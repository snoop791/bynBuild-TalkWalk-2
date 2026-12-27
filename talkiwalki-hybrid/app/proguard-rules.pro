# Release minification is disabled by default. Keep JS bridge methods if enabled later.
-keepclassmembers class com.talkiwalki.hybrid.ui.NativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
