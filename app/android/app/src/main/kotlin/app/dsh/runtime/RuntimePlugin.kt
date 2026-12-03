package app.dsh.runtime

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.PluginRegistry

/** Flutter bridge for the local runtime: MethodChannel `dsh/runtime`, EventChannel `dsh/runtime/events`. */
class RuntimePlugin :
    FlutterPlugin,
    ActivityAware,
    MethodChannel.MethodCallHandler,
    EventChannel.StreamHandler,
    PluginRegistry.RequestPermissionsResultListener {

    private lateinit var methods: MethodChannel
    private lateinit var events: EventChannel
    private lateinit var controller: RuntimeController
    private lateinit var appContext: android.content.Context
    private var sink: RuntimeController.EventSink? = null
    private var activity: ActivityPluginBinding? = null
    private var pendingStorageResult: MethodChannel.Result? = null

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        appContext = binding.applicationContext
        controller = RuntimeController.get(binding.applicationContext)
        methods = MethodChannel(binding.binaryMessenger, "dsh/runtime").also { it.setMethodCallHandler(this) }
        events = EventChannel(binding.binaryMessenger, "dsh/runtime/events").also { it.setStreamHandler(this) }
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        methods.setMethodCallHandler(null)
        events.setStreamHandler(null)
        sink?.let { controller.removeSink(it) }
        sink = null
    }

    // ActivityAware

    override fun onAttachedToActivity(binding: ActivityPluginBinding) {
        activity = binding
        binding.addRequestPermissionsResultListener(this)
    }

    override fun onDetachedFromActivityForConfigChanges() = onDetachedFromActivity()

    override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) = onAttachedToActivity(binding)

    override fun onDetachedFromActivity() {
        activity?.removeRequestPermissionsResultListener(this)
        activity = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getStatus" -> result.success(controller.status())
            "readLocalSettingsDocument" -> {
                val args = call.arguments as? Map<*, *>
                val base = args?.get("baseUrl") as? String
                val token = args?.get("token") as? String
                if (args?.keys != setOf("baseUrl", "token") || base.isNullOrEmpty() || token.isNullOrEmpty() ||
                    base.length > 256 || token.length > 256) result.error("config_document_invalid_request", null, null)
                else controller.readLocalSettingsDocument(base, token) { document, error ->
                    if (error == null) result.success(document) else result.error(error, null, null)
                }
            }
            "readWebOverride" -> {
                val bridge = call.argument<String>("bridge")
                if (bridge == null || bridge !in WebOverrides.BRIDGES) {
                    result.error("web_override_invalid_request", null, null)
                } else {
                    result.success(controller.readWebOverride(bridge))
                }
            }
            "listDeletableSessions" -> result.success(controller.listDeletableSessions())
            "deleteSession" -> {
                // Only the id is required: the shell resolves which project holds it.
                val project = call.argument<String>("project").orEmpty()
                val sessionId = call.argument<String>("sessionId")
                if (sessionId == null) {
                    result.error("session_invalid_request", null, null)
                } else {
                    controller.deleteSession(project, sessionId) { removed, error ->
                        if (removed == null) result.error(error ?: "session_delete_failed", null, null)
                        else result.success(mapOf(
                            "project" to removed.project,
                            "sessionId" to removed.sessionId,
                            "bytes" to removed.bytes,
                            "files" to removed.files,
                        ))
                    }
                }
            }
            "publishDiagnostics" -> {
                val markdown = call.argument<String>("markdown")
                result.success(if (markdown == null || markdown.length > 256 * 1024) null else controller.publishDiagnostics(markdown))
            }
            "install" -> {
                // A second call must not end the running unpack's foreground service.
                if (controller.phase == RuntimeController.Phase.INSTALLING) return result.error("install_busy", null, null)
                val intent = Intent(appContext, DshService::class.java).setAction(DshService.ACTION_INSTALL)
                    .putExtra("upgrade", controller.status()["installedVersion"] != null)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) appContext.startForegroundService(intent)
                else appContext.startService(intent)
                controller.install(dropKept = call.argument<Boolean>("dropKept") == true) { error ->
                    appContext.startService(
                        Intent(appContext, DshService::class.java).setAction(DshService.ACTION_INSTALL_DONE)
                            .putExtra(DshService.EXTRA_INSTALL_OK, error == null),
                    )
                    if (error == null) result.success(null) else result.error("install_failed", error.message, null)
                }
            }
            "start" -> {
                controller.start(
                    phoneStorage = call.argument<Boolean>("phoneStorage") == true,
                    mode = call.argument<String>("mode"),
                )
                result.success(null)
            }
            "stop" -> {
                controller.stop()
                result.success(null)
            }
            "getLogs" -> result.success(controller.recentLogs(call.argument<Int>("lines") ?: 500))
            "getLogSnapshot" -> result.success(controller.logSnapshot((call.argument<Int>("lines") ?: 300).coerceIn(0, 2000)))
            "reset" -> controller.reset(ResetKeep.fromWire(call.argument<List<String>>("keep").orEmpty())) { error ->
                if (error == null) result.success(null) else result.error("reset_failed", error.message, null)
            }
            "safePreflight" -> controller.safePreflight { result.success(it) }
            "moveAside" -> controller.moveAside(call.argument<List<String>>("paths") ?: emptyList()) { moved, error ->
                if (error == null) result.success(moved) else result.error(if (error is RuntimeNotStoppedException) "runtime_not_stopped" else "move_failed", error.message, null)
            }
            "clearFailure" -> {
                controller.clearFailure()
                result.success(null)
            }
            "setAutoSafe" -> {
                controller.setAutoSafe(call.argument<Boolean>("enabled") != false)
                result.success(null)
            }
            "failureLog" -> result.success(controller.failureLog())
            "batteryExempt" -> {
                val pm = appContext.getSystemService(Context.POWER_SERVICE) as PowerManager
                result.success(pm.isIgnoringBatteryOptimizations(appContext.packageName))
            }
            "requestBatteryExempt" -> result.success(requestBatteryExempt())
            "backgroundSettings" -> result.success(
                mapOf(
                    "vendor" to VendorSettings.vendorOf(Build.MANUFACTURER, Build.BRAND),
                    "label" to appContext.applicationInfo.loadLabel(appContext.packageManager).toString(),
                ),
            )
            "openBackgroundSettings" -> result.success(openVendorSettings(VendorSettings.Switch.BACKGROUND))
            "openVendorSettings" -> result.success(
                openVendorSettings(VendorSettings.Switch.parse(call.argument<String>("switch")) ?: VendorSettings.Switch.BACKGROUND),
            )
            "networkMetered" -> result.success(networkMetered())
            "openAppDetails" -> result.success(openAppDetails())
            "storageStatus" -> result.success(PhoneStorage.status(appContext))
            "requestStorage" -> requestStorage(result)
            "openAllFilesAccess" -> {
                val intent = PhoneStorage.allFilesAccessIntent(appContext)
                if (intent != null) runCatching { appContext.startActivity(intent) }
                result.success(intent != null)
            }
            else -> result.notImplemented()
        }
    }

    /** File-permission recovery for the local web shell. */
    private fun openAppDetails(): Boolean = runCatching {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${appContext.packageName}"))
        val host = activity?.activity
        if (host != null) host.startActivity(intent)
        else appContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }.isSuccess

    /** The system's "ignore battery optimizations" dialog, else the closest settings page that opens. */
    private fun requestBatteryExempt(): Boolean {
        val packageUri = Uri.parse("package:${appContext.packageName}")
        val host = activity?.activity
        for (intent in listOf(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri),
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri),
        )) {
            val started = runCatching {
                if (host != null) host.startActivity(intent)
                else appContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }.isSuccess
            if (started) return true
        }
        return false
    }

    /**
     * The vendor's own page for [switch] when one resolves, else this app's system details page:
     * `vendor`, `details`, or null when neither opened.
     */
    private fun openVendorSettings(switch: VendorSettings.Switch): String? {
        val pm = appContext.packageManager
        val packageName = appContext.packageName
        val host = activity?.activity
        fun launch(intent: Intent): Boolean = runCatching {
            if (host != null) host.startActivity(intent)
            else appContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.isSuccess
        val vendor = VendorSettings.vendorOf(Build.MANUFACTURER, Build.BRAND)
        for (page in VendorSettings.pages(vendor, switch)) {
            val cls = page.cls
            val intent = if (cls != null) {
                Intent().setComponent(ComponentName(page.pkg, cls))
            } else {
                Intent(page.action ?: continue).setPackage(page.pkg)
            }
            page.packageExtra?.let { intent.putExtra(it, packageName) }
            page.labelExtra?.let { intent.putExtra(it, appContext.applicationInfo.loadLabel(pm).toString()) }
            val info = runCatching { intent.resolveActivityInfo(pm, 0) }.getOrNull()
            if (info?.exported != true) continue
            if (cls == null) intent.setClassName(info.packageName, info.name)
            if (launch(intent)) return "vendor"
        }
        val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
        return if (launch(details)) "details" else null
    }

    /** Whether the active network is metered (mobile data, a metered hotspot); null when unknown. */
    private fun networkMetered(): Boolean? = runCatching {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
        if (cm.activeNetwork == null) null else cm.isActiveNetworkMetered
    }.getOrNull()

    /** Asks for READ/WRITE_EXTERNAL_STORAGE; answers with the resulting status map. */
    private fun requestStorage(result: MethodChannel.Result) {
        if (PhoneStorage.isGranted(appContext)) return result.success(PhoneStorage.status(appContext))
        val host: Activity = activity?.activity ?: return result.error("no_activity", "no foreground activity", null)
        pendingStorageResult?.success(PhoneStorage.status(appContext))
        pendingStorageResult = result
        host.requestPermissions(
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE),
            STORAGE_REQUEST,
        )
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray): Boolean {
        if (requestCode != STORAGE_REQUEST) return false
        pendingStorageResult?.success(PhoneStorage.status(appContext))
        pendingStorageResult = null
        return true
    }

    override fun onListen(arguments: Any?, events: EventChannel.EventSink) {
        sink?.let { controller.removeSink(it) }
        val s = RuntimeController.EventSink { events.success(it) }
        sink = s
        controller.addSink(s)
        events.success(mapOf("type" to "status", "status" to controller.status()))
    }

    override fun onCancel(arguments: Any?) {
        sink?.let { controller.removeSink(it) }
        sink = null
    }

    companion object {
        private const val STORAGE_REQUEST = 0x5d5
    }
}
