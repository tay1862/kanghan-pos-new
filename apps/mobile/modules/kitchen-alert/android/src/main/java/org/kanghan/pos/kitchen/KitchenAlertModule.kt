package org.kanghan.pos.kitchen

import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class KitchenAlertModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KanghanKitchenAlert")
    AsyncFunction("play") {
      if (appContext.currentActivity?.hasWindowFocus() != true) return@AsyncFunction false
      val sound = ToneGenerator(AudioManager.STREAM_MUSIC, 55)
      val started = sound.startTone(ToneGenerator.TONE_PROP_BEEP, 130)
      Handler(Looper.getMainLooper()).postDelayed({ sound.release() }, 200)
      started
    }.runOnQueue(Queues.MAIN)
  }
}
