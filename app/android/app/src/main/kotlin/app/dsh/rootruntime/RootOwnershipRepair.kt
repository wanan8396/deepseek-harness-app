package app.dsh.rootruntime

import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.IOException
import java.nio.file.Files

/** Runs only outside the retired mount/PID namespace. No recursive chown command or symlink walk. */
internal object RootOwnershipRepair {
    fun repair(rootfs: File, uid: Int, gid: Int): Boolean {
        require(uid >= 10000 && gid >= 10000)
        if (NativeRootRepair.tryRepair(rootfs, uid, gid)) return true
        RootRepairTree.repair(rootfs.toPath(), uid, stat = { path ->
            val stat = Os.lstat(path.toString())
            RootRepairTree.Entry(stat.st_dev, stat.st_ino, stat.st_uid, stat.st_nlink, stat.st_mode,
                OsConstants.S_ISDIR(stat.st_mode), OsConstants.S_ISLNK(stat.st_mode))
        }, restore = { path, entry ->
            Os.lchown(path.toString(), uid, gid)
            // chown clears set-id bits; restore the previous mode without following symlinks.
            if (!entry.symlink) Os.chmod(path.toString(), entry.mode and 0xfff)
        })
        return false
    }

    private fun writeMarker(plan: RootLaunchPlan, value: org.json.JSONObject) {
        val marker = File(plan.marker).toPath()
        check(!Files.isSymbolicLink(marker))
        val temporary = Files.createTempFile(marker.parent, ".root-owner-", ".tmp")
        try {
            Os.chown(temporary.toString(), plan.appUid, plan.appGid); Os.chmod(temporary.toString(), 0x180)
            java.io.FileOutputStream(temporary.toFile()).use { out -> out.write(value.toString().toByteArray()); out.fd.sync() }
            Files.move(temporary, marker, java.nio.file.StandardCopyOption.ATOMIC_MOVE, java.nio.file.StandardCopyOption.REPLACE_EXISTING)
        } finally { Files.deleteIfExists(temporary) }
    }

    fun recordNamespace(plan: RootLaunchPlan, identity: org.json.JSONObject): java.io.FileDescriptor {
        val pid = identity.getInt("hostPid")
        val namespace = identity.getString("namespace")
        check(pid > 1 && namespace != Os.readlink("/proc/self/ns/mnt"))
        check(Os.stat("/proc/$pid").st_uid == 0 && Os.readlink("/proc/$pid/ns/mnt") == namespace)
        check(File("/proc/$pid/stat").readText().substringAfterLast(") ").split(' ')[19] == identity.getString("started"))
        val pin = Os.open("/proc/$pid/ns/mnt", OsConstants.O_RDONLY or OsConstants.O_CLOEXEC, 0)
        try {
            val pending = RootCleanupGate.read(File(plan.marker)) ?: throw IOException("root_cleanup_marker")
            check(RootCleanupGate.matches(pending, plan) && !pending.has("hostPid") && !pending.has("namespaceRetired"))
            val value = org.json.JSONObject().put("v", 1).put("rootfs", plan.rootfs).put("appUid", plan.appUid).put("appGid", plan.appGid)
                .put("bootId", RootBootIdentity.valid(File("/proc/sys/kernel/random/boot_id").readText()))
                .put("hostPid", pid).put("started", identity.getString("started")).put("namespace", namespace)
                .put("cleanupId", plan.cleanupId)
            writeMarker(plan, value)
            return pin
        } catch (error: Exception) { Os.close(pin); throw error }
    }

    /** Namespace identity is unique and pinned by the supervisor. Never select by UID alone. */
    fun killNamespace(namespace: String, anchor: Int, keepAnchor: Boolean) {
        check(namespace.startsWith("mnt:[") && anchor > 1)
        fun members(): Map<Int, String> = buildMap {
            val directories = File("/proc").listFiles() ?: throw IOException("root_cleanup_observation")
            for (dir in directories) {
                val pid = dir.name.toIntOrNull() ?: continue
                if (pid == anchor) continue
                val ns = runCatching { Os.readlink("/proc/$pid/ns/mnt") }.getOrNull() ?: continue
                if (ns != namespace) continue
                // Only a member needs its identity read and parsed. The
                // signal path below still rechecks both start time and namespace.
                val stat = runCatching { File(dir, "stat").readText().substringAfterLast(") ").split(' ') }.getOrNull() ?: continue
                if (stat.getOrNull(0) == "Z" || stat.getOrNull(0) == "X") continue
                put(pid, stat.getOrNull(19) ?: throw IOException("root_cleanup_observation"))
            }
        }
        val deadline = System.nanoTime() + 5_000_000_000L
        while (true) {
            val owned = members()
            if (owned.isEmpty()) break
            for ((pid, born) in owned) runCatching {
                val now = File("/proc/$pid/stat").readText().substringAfterLast(") ").split(' ')
                if (now.getOrNull(19) == born && Os.readlink("/proc/$pid/ns/mnt") == namespace) Os.kill(pid, OsConstants.SIGKILL)
            }
            if (System.nanoTime() > deadline) throw IOException("root_cleanup_process")
            Thread.sleep(25)
        }
        if (!keepAnchor) runCatching {
            if (Os.readlink("/proc/$anchor/ns/mnt") == namespace) Os.kill(anchor, OsConstants.SIGKILL)
        }
    }

    fun markNamespaceRetired(plan: RootLaunchPlan) {
        val value = RootCleanupGate.read(File(plan.marker)) ?: throw IOException("root_cleanup_marker")
        check(RootCleanupGate.matches(value, plan))
        writeMarker(plan, value.put("namespaceRetired", true))
    }

    fun retireRecordedNamespace(plan: RootLaunchPlan, pinned: java.io.FileDescriptor? = null) {
        val value = RootCleanupGate.read(File(plan.marker)) ?: throw IOException("root_cleanup_marker")
        check(RootCleanupGate.matches(value, plan))
        if (value.optBoolean("namespaceRetired") || !value.has("hostPid")) return
        val recordedBoot = if (value.has("bootId")) value.getString("bootId") else null
        val currentBoot = File("/proc/sys/kernel/random/boot_id").readText()
        val previousBoot = RootBootIdentity.previousBoot(recordedBoot, currentBoot, value.getString("started"),
            if (recordedBoot == null) File("/proc/uptime").readText().trim().substringBefore(' ') else "0",
            if (recordedBoot == null) Os.sysconf(OsConstants._SC_CLK_TCK) else 1)
        if (previousBoot) {
            // Reboot retired every old namespace. Its numeric inode/PID may now
            // belong to unrelated apps: never inspect or signal by that old name.
            markNamespaceRetired(plan)
            return
        }
        val pid = value.getInt("hostPid"); val namespace = value.getString("namespace")
        check(namespace != Os.readlink("/proc/self/ns/mnt"))
        val stillAnchor = runCatching {
            File("/proc/$pid/stat").readText().substringAfterLast(") ").split(' ')[19] == value.getString("started") &&
                Os.readlink("/proc/$pid/ns/mnt") == namespace
        }.getOrDefault(false)
        if (!stillAnchor && pinned == null) throw IOException("root_cleanup_namespace_unknown")
        val pin = pinned ?: Os.open("/proc/$pid/ns/mnt", OsConstants.O_RDONLY or OsConstants.O_CLOEXEC, 0)
        try {
            killNamespace(namespace, pid, keepAnchor = true)
            markNamespaceRetired(plan)
            if (stillAnchor) killNamespace(namespace, pid, keepAnchor = false)
        } finally { if (pinned == null) Os.close(pin) }
    }

    fun finish(plan: RootLaunchPlan): Boolean {
        val marker = File(plan.marker)
        val before = RootCleanupGate.read(marker) ?: throw IOException("root_cleanup_marker")
        if (!RootCleanupGate.matches(before, plan)) throw IOException("root_cleanup_changed")
        val native = repair(File(plan.rootfs), plan.appUid, plan.appGid)
        val after = RootCleanupGate.read(marker) ?: throw IOException("root_cleanup_marker")
        if (!RootCleanupGate.matches(after, plan)) throw IOException("root_cleanup_changed")
        Files.deleteIfExists(marker.toPath())
        return native
    }
}
