package app.dsh.rootruntime

import android.system.Os
import android.system.OsConstants
import java.io.File

/** app_process has no application native-library search path. Never search the guest. */
@androidx.annotation.Keep
internal object NativeRootRepair {
    private external fun repairTree(root: String, uid: Int, gid: Int)

    private val available by lazy {
        try {
            val path = installedLibrary(System.getenv("CLASSPATH").orEmpty(), System.getProperty("os.arch").orEmpty())
                ?: return@lazy false
            // Require a package-manager owned chain without symlinks or untrusted writers.
            var current = File(path)
            while (current.path != "/data") {
                val st = Os.lstat(current.path)
                if (st.st_uid != 0 && st.st_uid != 1000) return@lazy false
                if (st.st_mode and 2 != 0 || (st.st_mode and 16 != 0 && st.st_gid != 0 && st.st_gid != 1000)) return@lazy false
                if (current.path == path) {
                    if (!OsConstants.S_ISREG(st.st_mode)) return@lazy false
                } else if (!OsConstants.S_ISDIR(st.st_mode)) return@lazy false
                current = requireNotNull(current.parentFile)
            }
            System.load(path)
            true
        } catch (_: UnsatisfiedLinkError) { false }
        catch (_: Exception) { false }
    }

    internal fun installedLibrary(classpath: String, arch: String): String? {
        val apk = classpath.substringBefore(':')
        if (!apk.matches(Regex("/data/app/(~~[A-Za-z0-9_=-]+/)?app\\.dsh-[A-Za-z0-9_=-]+/base\\.apk"))) return null
        val abi = when (arch) {
            "aarch64", "arm64" -> "arm64"
            "x86_64", "amd64" -> "x86_64"
            else -> return null
        }
        return apk.removeSuffix("base.apk") + "lib/$abi/libdsh_repair.so"
    }

    fun tryRepair(root: File, uid: Int, gid: Int): Boolean {
        if (!available) {
            android.util.Log.i("DSH-RootCleanup", "ownership backend=kotlin")
            return false
        }
        android.util.Log.i("DSH-RootCleanup", "ownership backend=native")
        // No fallback after entering the native walker: any traversal/write error blocks startup.
        repairTree(root.absolutePath, uid, gid)
        return true
    }
}
