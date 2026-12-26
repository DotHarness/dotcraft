package com.dotharness.dotcraft.appupdate

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.IntentSender
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

private const val ANSWER_GRACE_MS = 2_000L

class AppUpdateModule : Module() {
  private var prompted: Int? = null

  override fun definition() = ModuleDefinition {
    Name("AppUpdate")

    AsyncFunction("install") { uri: String, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val apk = File(requireNotNull(Uri.parse(uri).path))
      val installer = context.packageManager.packageInstaller
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
        setAppPackageName(context.packageName)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
      }
      val id = installer.createSession(params)
      try {
        installer.openSession(id).use { session ->
          session.openWrite("base", 0, apk.length()).use { output ->
            apk.inputStream().use { it.copyTo(output) }
            session.fsync(output)
          }
          session.commit(statusSender(context, id, promise))
        }
      } catch (error: Exception) {
        installer.abandonSession(id)
        throw error
      }
    }

    // Returning to the app without answering leaves the system prompt behind. Abandoning the session reports it
    // as declined, and Android ignores that once an accepted install has begun.
    OnActivityEntersForeground {
      prompted?.let { id ->
        Handler(Looper.getMainLooper()).postDelayed({
          if (prompted == id) appContext.reactContext?.packageManager?.packageInstaller?.abandonSession(id)
        }, ANSWER_GRACE_MS)
      }
    }
  }

  private fun statusSender(context: Context, id: Int, promise: Promise): IntentSender {
    val action = "${context.packageName}.UPDATE_STATUS.$id"
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(receiverContext: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
          prompted = id
          IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)?.let {
            context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
          }
          return
        }
        prompted = null
        context.unregisterReceiver(this)
        when (status) {
          PackageInstaller.STATUS_SUCCESS -> promise.resolve(true)
          PackageInstaller.STATUS_FAILURE_ABORTED -> promise.resolve(false)
          else -> promise.reject(
            CodedException("INSTALL_FAILED", intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Status $status", null),
          )
        }
      }
    }
    ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
    val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    return PendingIntent.getBroadcast(
      context,
      id,
      Intent(action).setPackage(context.packageName),
      PendingIntent.FLAG_UPDATE_CURRENT or mutable,
    ).intentSender
  }
}
