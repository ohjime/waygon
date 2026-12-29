package com.openwagon.signin

import android.app.Activity
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ResolveInfo
import android.content.pm.ServiceInfo
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsService
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WaygonSignInTest {
  private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()

  private fun installBrowser(ephemeral: Boolean) {
    val action = CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION
    val service = ResolveInfo().apply {
      filter = IntentFilter(action).apply {
        if (ephemeral) addCategory(CustomTabsService.CATEGORY_EPHEMERAL_BROWSING)
      }
      serviceInfo = ServiceInfo().apply {
        name = "Browser"
        packageName = "com.android.chrome"
      }
    }
    shadowOf(activity.packageManager).addResolveInfoForIntent(Intent(action), service)
  }

  @Test fun refusesSharedCookies() {
    assertNull(approvalIntent(activity, "EXAMPLE"))
    installBrowser(false)
    assertNull(approvalIntent(activity, "EXAMPLE"))
  }

  @Test fun onlyPrivateAdjustableSheetForWaygon() {
    installBrowser(true)
    assertNull(approvalIntent(activity, "https://wrong.invalid"))
    assertNull(approvalIntent(activity, "EXAMPLE&next=other"))
    val intent = requireNotNull(approvalIntent(activity, "EXAMPLE"))
    assertEquals("com.android.chrome", intent.`package`)
    assertEquals("https://auth.waygon.dev/realms/waygon/device?user_code=EXAMPLE", intent.data.toString())
    assertTrue(intent.getBooleanExtra(CustomTabsIntent.EXTRA_ENABLE_EPHEMERAL_BROWSING, false))
    assertEquals(activity.windowManager.currentWindowMetrics.bounds.height() * 82 / 100,
      CustomTabsIntent.getInitialActivityHeightPx(intent))
    assertEquals(16, CustomTabsIntent.getToolbarCornerRadiusDp(intent))
    assertFalse(CustomTabsIntent.isBackgroundInteractionEnabled(intent))
    assertEquals(0, intent.flags and Intent.FLAG_ACTIVITY_NEW_TASK)
  }
}
