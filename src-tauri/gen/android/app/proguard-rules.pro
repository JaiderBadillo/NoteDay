# The page calls these by name.
-keepclassmembers class com.ornoteday.app.** {
    @android.webkit.JavascriptInterface public *;
}

# Android does not have these, and Jackson checks before using them.
-dontwarn java.beans.**
