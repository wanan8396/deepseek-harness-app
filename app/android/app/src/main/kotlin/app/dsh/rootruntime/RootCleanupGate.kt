package app.dsh.rootruntime

import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.channels.OverlappingFileLockException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.NoSuchFileException
import java.nio.file.StandardOpenOption.READ
import java.nio.file.StandardOpenOption.WRITE
import java.nio.file.attribute.BasicFileAttributes
import java.nio.file.attribute.PosixFilePermissions
import java.util.concurrent.TimeUnit

/** The marker is atomically replaced. Lock a stable sibling outside the guest instead. */
internal object RootCleanupGate {
    private fun lockPath(marker: File) = marker.toPath().resolveSibling("${marker.name}.lock")

    // Created only by the app UID, including the first recovery after upgrading.
    fun prepare(marker: File) {
        val path = lockPath(marker)
        check(!Files.isSymbolicLink(path.parent))
        if (Files.notExists(path.parent, NOFOLLOW_LINKS)) Files.createDirectories(path.parent)
        try {
            Files.createFile(path, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")))
        } catch (_: FileAlreadyExistsException) { check(Files.isRegularFile(path, NOFOLLOW_LINKS)) }
    }

    fun read(marker: File): JSONObject? {
        val path = marker.toPath()
        return try {
            val attributes = Files.readAttributes(path, BasicFileAttributes::class.java, NOFOLLOW_LINKS)
            check(attributes.isRegularFile)
            FileChannel.open(path, READ, NOFOLLOW_LINKS).use { channel ->
                val size = channel.size()
                check(size in 1L..16384L)
                val data = ByteBuffer.allocate(size.toInt())
                while (data.hasRemaining()) if (channel.read(data) <= 0) throw IOException("root_cleanup_marker")
                RootRuntimeProtocol.json(data.array())
            }
        } catch (_: NoSuchFileException) { null }
    }

    fun matches(value: JSONObject, plan: RootLaunchPlan): Boolean =
        value.getInt("v") == 1 && value.getString("rootfs") == plan.rootfs &&
            value.getInt("appUid") == plan.appUid && value.getInt("appGid") == plan.appGid &&
            value.optString("cleanupId", "") == plan.cleanupId

    private fun acquire(marker: File, timeoutMs: Long): FileChannel {
        val path = lockPath(marker)
        check(Files.isRegularFile(path, NOFOLLOW_LINKS))
        val channel = FileChannel.open(path, WRITE, NOFOLLOW_LINKS)
        try {
            val start = System.nanoTime()
            var lock = try { channel.tryLock() } catch (_: OverlappingFileLockException) { null }
            while (lock == null) {
                if (System.nanoTime() - start >= TimeUnit.MILLISECONDS.toNanos(timeoutMs)) throw IOException("root_cleanup_busy")
                Thread.sleep(25)
                lock = try { channel.tryLock() } catch (_: OverlappingFileLockException) { null }
            }
            return channel // Closing the channel or process releases the OS lock.
        } catch (failure: Throwable) { channel.close(); throw failure }
    }

    fun publish(marker: File, timeoutMs: Long = 5_000, write: () -> Unit) {
        prepare(marker)
        acquire(marker, timeoutMs).use {
            check(Files.notExists(marker.toPath(), NOFOLLOW_LINKS)) { "root_cleanup_blocked" }
            write()
        }
    }

    /** Hold the lease from before namespace creation through the final marker removal. */
    fun claim(plan: RootLaunchPlan): FileChannel {
        val marker = File(plan.marker)
        val channel = acquire(marker, 5_000)
        try {
            val value = checkNotNull(read(marker))
            check(plan.cleanupId.isNotEmpty() && matches(value, plan) && !value.has("hostPid") && !value.has("namespaceRetired"))
            return channel
        } catch (failure: Throwable) { channel.close(); throw failure }
    }

    /** Never act on another generation, even if a delayed recovery arrives after a relaunch. */
    fun recover(plan: RootLaunchPlan, timeoutMs: Long = 90_000, repair: () -> Unit): Boolean {
        val marker = File(plan.marker)
        acquire(marker, timeoutMs).use {
            val value = read(marker) ?: return false // Already completed by the exiting supervisor.
            check(matches(value, plan)) { "root_cleanup_changed" }
            repair()
            check(Files.notExists(marker.toPath(), NOFOLLOW_LINKS)) { "root_cleanup_blocked" }
            return true
        }
    }
}
