# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# Çengora notu (2026-12-11): Capacitor 8.6.3 annotation keep kuralını
# (-keep @interface com.getcapacitor.**) consumer rules içinde getirir;
# buraya geniş keep (-keep class com.getcapacitor.** / -dontobfuscate)
# EKLENMEZ, DEX optimizasyon ölçümünü bozar. Plugin eklenirse o pluginin
# belgelenmiş kuralı buraya tek tek eklenir.
