package app.dsh.rootruntime

import app.dsh.runtime.SessionDeletion
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class RootSessionOperationsTest {
    @get:Rule val temp = TemporaryFolder()
    private val id = "842ba281-53d0-4b65-be5e-268ed63bd333"
    private fun request() = JSONObject().put("id", 1).put("op", "sessionDelete").put("project", "").put("sessionId", id)
    private fun plan(rootfs: File, env: List<String> = emptyList()) = RootLaunchPlan(rootfs.absolutePath, 10123, 10123,
        File(rootfs.parentFile, "marker").absolutePath, listOf("/usr/bin/env", "-i") + env + listOf("/bin/sh", "-c", "true"), "/")
    private fun session(rootfs: File, home: SessionDeletion.Home): File =
        File(SessionDeletion.sessionsRoot(rootfs, home), "project/$id").also { check(it.mkdirs()) }

    @Test fun privilegedDeleteUsesOnlyTheAcceptedLaunchRootfs() {
        val rootfs = temp.newFolder("rootfs")
        val target = session(rootfs, SessionDeletion.Home.NORMAL)
        val other = session(temp.newFolder("other"), SessionDeletion.Home.NORMAL)
        val operations = requireNotNull(RootSessionOperations.from(plan(rootfs)))
        assertEquals(id, operations.delete(request()).sessionId)
        assertFalse(target.exists()); assertTrue(other.isDirectory)
    }

    @Test fun privilegedDeleteUsesLaunchProfileAndNeverTheOtherHome() {
        val rootfs = temp.newFolder("rootfs")
        val normal = session(rootfs, SessionDeletion.Home.NORMAL)
        val safe = session(rootfs, SessionDeletion.Home.SAFE)
        val operations = requireNotNull(RootSessionOperations.from(plan(rootfs, listOf("DSH_HOME=${SessionDeletion.Home.SAFE.guestPath}"))))
        operations.delete(request())
        assertTrue(normal.isDirectory); assertFalse(safe.exists())
    }

    @Test fun requestCannotInjectPathsHomesOrCommands() {
        val rootfs = temp.newFolder("rootfs")
        val target = session(rootfs, SessionDeletion.Home.NORMAL)
        val operations = requireNotNull(RootSessionOperations.from(plan(rootfs)))
        for (key in listOf("rootfs", "home", "argv", "path")) {
            try { operations.delete(request().put(key, "/outside")); fail("extra field $key") }
            catch (error: SessionDeletion.Failure) { assertEquals("session_invalid_request", error.code) }
        }
        assertTrue(target.exists())
    }

    @Test fun unsupportedLaunchHomeIsNotGuessedAndCommandTextIsNotEnvironment() {
        val rootfs = temp.newFolder("rootfs")
        assertNull(RootSessionOperations.from(plan(rootfs, listOf("DSH_HOME=/outside"))))
        val target = session(rootfs, SessionDeletion.Home.NORMAL)
        val launch = plan(rootfs).copy(argv = listOf("/usr/bin/env", "-i", "/bin/echo", "DSH_HOME=/outside"))
        requireNotNull(RootSessionOperations.from(launch)).delete(request())
        assertFalse(target.exists())
    }
}
