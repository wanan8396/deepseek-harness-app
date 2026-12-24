package app.dsh.runtime

import android.content.Context
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewStartUpConfig
import java.util.concurrent.Executor
import kotlin.concurrent.thread

/** Overlap WebView provider initialization with a local engine launch. No navigation,
 * cookies or extra WebView. Flutter's normal creation never waits for this hint. */
internal object WebViewWarmup {
    private var requested = false // LaunchStart runs on the main thread.

    @androidx.annotation.OptIn(markerClass = [WebViewCompat.ExperimentalAsyncStartUp::class])
    fun request(app: Context) {
        if (requested) return
        requested = true
        // A missing or outdated system component must not fail the engine start.
        runCatching {
            val executor = Executor { job ->
                thread(name = "dsh-webview-warm", isDaemon = true) {
                    runCatching { job.run() }
                }
            }
            val config = WebViewStartUpConfig.Builder(executor)
                .setShouldRunUiThreadStartUpTasks(false).build()
            WebViewCompat.startUpWebView(app.applicationContext, config) { _ -> }
        }
    }
}
