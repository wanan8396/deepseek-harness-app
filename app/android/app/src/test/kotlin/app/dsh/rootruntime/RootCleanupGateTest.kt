package app.dsh.rootruntime

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.util.concurrent.TimeUnit

class RootCleanupGateTest {
    @get:Rule val temp = TemporaryFolder()
    private val rootfs = "/fixture/rootfs"

    private fun plan(marker: File, id: String = "generation-1") =
        RootLaunchPlan(rootfs, 10123, 10123, marker.absolutePath,
            listOf("/usr/bin/env", "-i", "/bin/true"), "/", id)

    private fun pending(marker: File, id: String = "generation-1", extra: (JSONObject) -> Unit = {}) {
        val value = JSONObject().put("v", 1).put("rootfs", rootfs).put("appUid", 10123)
            .put("appGid", 10123).put("cleanupId", id)
        extra(value)
        marker.writeText(value.toString())
        RootCleanupGate.prepare(marker)
    }

    @Test fun completedExitCleanupIsReusedWithoutASecondScan() {
        val marker = File(temp.root, "pending.json")
        pending(marker)
        var repairs = 0
        assertTrue(RootCleanupGate.recover(plan(marker)) {
            repairs++
            Files.delete(marker.toPath())
        })
        assertEquals(1, repairs)
        assertFalse(marker.exists())
        assertFalse(RootCleanupGate.recover(plan(marker)) {
            repairs++
            fail("a completed cleanup must not run again")
        })
        assertEquals(1, repairs)
    }

    @Test fun failedCleanupKeepsMarkerAndCanRetry() {
        val marker = File(temp.root, "pending.json")
        pending(marker)
        var repairs = 0
        try {
            RootCleanupGate.recover(plan(marker)) {
                repairs++
                throw IOException("fixture failure")
            }
            fail("cleanup failure must be reported")
        } catch (failure: IOException) {
            assertEquals("fixture failure", failure.message)
        }
        assertTrue(marker.exists())
        assertTrue(RootCleanupGate.recover(plan(marker)) {
            repairs++
            Files.delete(marker.toPath())
        })
        assertEquals(2, repairs)
        assertFalse(marker.exists())
    }

    @Test fun delayedRecoveryCannotTouchANewGeneration() {
        val marker = File(temp.root, "pending.json")
        pending(marker, id = "new-generation")
        val before = marker.readText()
        var repairs = 0
        try {
            RootCleanupGate.recover(plan(marker, id = "old-generation")) {
                repairs++
                Files.delete(marker.toPath())
            }
            fail("a different cleanup generation must be rejected")
        } catch (_: IllegalStateException) { }
        assertEquals(before, marker.readText())
        assertEquals(0, repairs)
    }

    @Test fun launchLeaseBlocksAnotherCleanupAndReleasesOnClose() {
        val marker = File(temp.root, "pending.json")
        pending(marker)
        val lease = RootCleanupGate.claim(plan(marker))
        try {
            try {
                RootCleanupGate.publish(marker, 0) { fail("must not publish under another lease") }
                fail("another process must not publish under a live lease")
            } catch (_: IOException) { }
        } finally {
            lease.close()
        }
        assertTrue(RootCleanupGate.recover(plan(marker)) { Files.delete(marker.toPath()) })
    }

    @Test(timeout = 15000) fun reopeningProcessWaitsForExitAndDoesNotScanAgain() {
        val marker = File(temp.root, "pending.json")
        pending(marker)
        val launch = plan(marker)
        val cp = listOf(RecoveryProcess::class.java, RootCleanupGate::class.java, JSONObject::class.java, Unit::class.java)
            .map { File(requireNotNull(it.protectionDomain).codeSource.location.toURI()).path }.distinct().joinToString(File.pathSeparator)
        val java = File(System.getProperty("java.home"), "bin/java")
        val lease = RootCleanupGate.claim(launch)
        val child = ProcessBuilder(java.path, "-cp", cp, RecoveryProcess::class.java.name, launch.json().toString())
            .redirectError(ProcessBuilder.Redirect.INHERIT).start()
        try {
            assertEquals("waiting", child.inputStream.bufferedReader().readLine())
            Files.delete(marker.toPath())
            lease.close()
            assertTrue(child.waitFor(5, TimeUnit.SECONDS))
            assertEquals(0, child.exitValue())
        } finally {
            lease.close()
            if (child.isAlive) child.destroyForcibly()
        }
    }

    @Test fun linksAndOversizedMarkersAreNeverAcceptedAsCleanupProof() {
        val marker = File(temp.root, "pending.json")
        pending(marker)
        val link = Files.createSymbolicLink(temp.root.toPath().resolve("link"), marker.toPath()).toFile()
        assertTrue(runCatching { RootCleanupGate.read(link) }.exceptionOrNull() is IllegalStateException)
        marker.appendText(" ".repeat(16384))
        assertTrue(runCatching { RootCleanupGate.recover(plan(marker)) { fail() } }.exceptionOrNull() is IllegalStateException)
        assertTrue(marker.exists())
    }

    @Test fun aRunningNamespaceCannotBeClaimedForLaunch() {
        val marker = File(temp.root, "pending.json")
        pending(marker) { it.put("hostPid", 1234) }
        try {
            RootCleanupGate.claim(plan(marker))
            fail("a namespace marker must be recovered, not launched")
        } catch (_: IllegalStateException) { }
        assertTrue(marker.exists())
    }

    @Test fun legacyMarkerUsesEmptyCleanupIdOnlyForRecovery() {
        val marker = File(temp.root, "pending.json")
        pending(marker) { it.remove("cleanupId") }
        try {
            RootCleanupGate.recover(plan(marker, id = "unexpected")) { fail("must not repair another generation") }
            fail("non-empty generation must not match a legacy marker")
        } catch (_: IllegalStateException) { }
        assertTrue(RootCleanupGate.recover(plan(marker, id = "")) { Files.delete(marker.toPath()) })
    }

    @Test fun publishRefusesToReplaceAPendingMarker() {
        val marker = File(temp.root, "pending.json")
        pending(marker)
        val before = marker.readText()
        try {
            RootCleanupGate.publish(marker) { fail("must not replace a pending marker") }
            fail("a pending marker must block a new launch")
        } catch (_: IllegalStateException) { }
        assertEquals(before, marker.readText())
    }

    @Test fun nativeLibraryPathNeverComesFromTheGuestOrAnUninstalledDirectory() {
        assertNull(NativeRootRepair.installedLibrary("/fixture/rootfs/usr/lib/base.apk", "aarch64"))
        assertNull(NativeRootRepair.installedLibrary("/data/user/0/app.dsh/base.apk", "aarch64"))
        assertNull(NativeRootRepair.installedLibrary("/data/app/~~abc/app.dsh-def==/base.apk", "riscv64"))
        assertEquals("/data/app/~~abc/app.dsh-def==/lib/arm64/libdsh_repair.so",
            NativeRootRepair.installedLibrary("/data/app/~~abc/app.dsh-def==/base.apk:/data/app/~~abc/app.dsh-def==/split_config.arm64_v8a.apk", "aarch64"))
        assertEquals("/data/app/~~abc/app.dsh-def==/lib/x86_64/libdsh_repair.so",
            NativeRootRepair.installedLibrary("/data/app/~~abc/app.dsh-def==/base.apk", "amd64"))
    }
}

/** Separate JVM: exercise the OS lock, not just OverlappingFileLockException. */
object RecoveryProcess {
    @JvmStatic fun main(args: Array<String>) {
        val launch = RootLaunchPlan.parse(JSONObject(args.single()))
        try {
            RootCleanupGate.recover(launch, 0) { error("scanned during live lease") }
            error("live lease ignored")
        } catch (busy: IOException) { check(busy.message == "root_cleanup_busy") }
        println("waiting")
        check(!RootCleanupGate.recover(launch, 5000) { error("repeated scan after exit") })
    }
}
