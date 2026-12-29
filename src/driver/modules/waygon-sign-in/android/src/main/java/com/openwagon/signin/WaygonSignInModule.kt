package com.openwagon.signin

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.Keep
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference

// This tab can only approve a Waygon device challenge. The app never inspects
// credentials, page content, browser cookies or any activity result data.
internal fun approvalIntent(host: Activity, code: String): Intent? {
  if (!Regex("[A-Za-z0-9-]{4,32}").matches(code)) return null
  val preferred = CustomTabsClient.getPackageName(host, null)
  val browser = listOfNotNull(preferred, "com.android.chrome").distinct().firstOrNull {
    CustomTabsClient.isEphemeralBrowsingSupported(host, it)
  } ?: return null

  val height = if (Build.VERSION.SDK_INT >= 30) {
    host.windowManager.currentWindowMetrics.bounds.height()
  } else {
    host.resources.displayMetrics.heightPixels
  }
  val verification = Uri.parse("https://auth.waygon.dev/realms/waygon/device")
    .buildUpon().appendQueryParameter("user_code", code).build()
  return CustomTabsIntent.Builder()
    .setEphemeralBrowsingEnabled(true)
    .setInitialActivityHeightPx(height * 82 / 100, CustomTabsIntent.ACTIVITY_HEIGHT_ADJUSTABLE)
    .setToolbarCornerRadiusDp(16)
    .setBackgroundInteractionEnabled(false)
    .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
    .setShowTitle(true)
    .build().intent.apply {
      setPackage(browser)
      data = verification
    }
}

// Keep the module entry point identifiable in the minified APK for release verification.
@Keep
class WaygonSignInModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var request = 0x5700
  private var pending: Promise? = null
  private var owner = WeakReference<Activity>(null)

  private fun complete(opened: Boolean) {
    val result = pending ?: return
    pending = null
    owner.clear()
    result.resolve(opened)
  }

  override fun definition() = ModuleDefinition {
    Name("WaygonSignIn")

    AsyncFunction("open") { code: String, promise: Promise ->
      val host = appContext.currentActivity
      if (host == null || host.isFinishing || host.isDestroyed || pending != null) {
        promise.resolve(false)
        return@AsyncFunction
      }
      val intent = approvalIntent(host, code)
      if (intent == null) {
        promise.resolve(false)
        return@AsyncFunction
      }
      pending = promise
      owner = WeakReference(host)
      request = 0x5700 + ((request + 1) and 0xff)
      try {
        // Starting for a result enables a partial tab without a warm-up session.
        // It also lets us finish just this tab after the API confirms approval.
        @Suppress("DEPRECATION")
        host.startActivityForResult(intent, request)
      } catch (_: ActivityNotFoundException) {
        complete(false)
      } catch (_: SecurityException) {
        complete(false)
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, result ->
      if (result.requestCode == request) complete(true)
    }
    OnActivityDestroys { complete(true) }

    AsyncFunction("dismiss") {
      if (pending != null) {
        owner.get()?.finishActivity(request)
        complete(true)
      }
    }.runOnQueue(Queues.MAIN)

    // React Native pauses JavaScript timers when a browser takes focus. A single
    // bounded wake-up lets the existing poller finish even while the sheet is up.
    AsyncFunction("wakeAfter") { milliseconds: Int, promise: Promise ->
      main.postDelayed({ promise.resolve(null) }, milliseconds.coerceIn(1, 60_000).toLong())
    }
  }
}
