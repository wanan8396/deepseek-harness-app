package app.dsh.runtime

import org.junit.Assert.*
import java.nio.file.Files
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class SessionDeletionTest {
    @get:Rule val temp = TemporaryFolder()
    private val id = "842ba281-53d0-4b65-be5e-268ed63bd333"

    private fun session(rootfs: File, project: String = "project", home: SessionDeletion.Home = SessionDeletion.Home.NORMAL): File =
        File(File(SessionDeletion.sessionsRoot(rootfs, home), project), id).also { check(it.mkdirs()) }

    private fun failure(code: String, action: () -> Unit) {
        try { action(); fail("expected $code") }
        catch (error: SessionDeletion.Failure) { assertEquals(code, error.code) }
    }

    @Test fun deletesOnlyTheRequestedSessionAndCountsRegularFiles() {
        val rootfs = temp.newFolder("rootfs")
        val target = session(rootfs)
        File(target, "session.v4.jsonl.zstd").writeText("data")
        val nested = File(target, "nested").also { check(it.mkdir()) }
        File(nested, "attachment").writeText("123")
        val sibling = File(target.parentFile, "ab".repeat(16)).also { check(it.mkdir()) }
        val mutations = File(target.parentFile, "_mutations").also { check(it.mkdir()) }
        assertEquals(SessionDeletion.Removed("project", id, 7, 2), SessionDeletion.resolveAndDelete(rootfs, "", id))
        assertFalse(target.exists()); assertTrue(sibling.isDirectory); assertTrue(mutations.isDirectory)
    }

    @Test fun staleProjectHintResolvesTheIdWithoutTouchingItsOldProject() {
        val rootfs = temp.newFolder("rootfs")
        val target = session(rootfs, "new-project")
        val old = File(target.parentFile.parentFile, "old-project").also { check(it.mkdir()) }
        assertEquals("new-project", SessionDeletion.resolveAndDelete(rootfs, "old-project", id).project)
        assertFalse(target.exists()); assertTrue(old.isDirectory)
    }

    @Test fun normalAndRescueHomesRemainIsolated() {
        val rootfs = temp.newFolder("rootfs")
        val normal = session(rootfs)
        val safe = session(rootfs, home = SessionDeletion.Home.SAFE)
        SessionDeletion.resolveAndDelete(rootfs, "", id, SessionDeletion.Home.SAFE)
        assertFalse(safe.exists()); assertTrue(normal.isDirectory)
        assertNull(SessionDeletion.projectOf(rootfs, id, SessionDeletion.Home.SAFE))
        assertEquals("project", SessionDeletion.projectOf(rootfs, id))
    }

    @Test fun officialMaximumLengthProjectAndNoCwdKeepTheSameSessionLayout() {
        val rootfs = temp.newFolder("rootfs")
        // alpha.4 JSONL projectKey: `--` + at most 251 ASCII characters + `--`.
        val project = "--" + "a".repeat(251) + "--"
        val target = session(rootfs, project)
        File(target, "session.v4.jsonl.zstd").writeText("v4")
        val noCwd = File(SessionDeletion.sessionsRoot(rootfs), "_no-cwd").also { check(it.mkdir()) }
        assertEquals(mapOf(project to listOf(id)), SessionDeletion.list(rootfs))
        assertEquals(project, SessionDeletion.resolveAndDelete(rootfs, "", id).project)
        assertFalse(target.exists()); assertTrue(noCwd.isDirectory)
        failure("session_project_invalid") { SessionDeletion.validateRequest("a".repeat(256), id) }
    }

    @Test fun duplicateIdsAreNotGuessed() {
        val rootfs = temp.newFolder("rootfs")
        val one = session(rootfs, "one")
        val two = session(rootfs, "two")
        failure("session_ambiguous") { SessionDeletion.resolveAndDelete(rootfs, "one", id) }
        assertTrue(one.exists()); assertTrue(two.exists())
    }

    @Test fun malformedIdsAndProjectNamesChangeNothing() {
        val rootfs = temp.newFolder("rootfs")
        val target = session(rootfs)
        for (invalid in listOf("", "_mutations", "../$id", "$id/child", "$id\u0000")) {
            failure("session_id_invalid") { SessionDeletion.resolveAndDelete(rootfs, "", invalid) }
        }
        for (invalid in listOf("..", ".hidden", "../project", "a\\b", "bad\u0000")) {
            failure("session_project_invalid") { SessionDeletion.resolveAndDelete(rootfs, invalid, id) }
        }
        assertTrue(target.exists())
    }

    @Test fun absentSessionHasAnExplicitError() {
        val rootfs = temp.newFolder("rootfs")
        session(rootfs)
        failure("session_unknown") { SessionDeletion.resolveAndDelete(rootfs, "project", "ab".repeat(16)) }
    }

    @Test fun sessionAndProjectSymlinksNeverDeleteTheirDestination() {
        val rootfs = temp.newFolder("rootfs")
        val target = session(rootfs)
        val outside = temp.newFolder("outside")
        val sentinel = File(outside, "sentinel").also { it.writeText("keep") }
        check(target.delete())
        Files.createSymbolicLink(target.toPath(), outside.toPath())
        failure("session_path_unsafe") { SessionDeletion.resolveAndDelete(rootfs, "", id) }
        failure("session_path_unsafe") { SessionDeletion.delete(rootfs, "project", id) }
        Files.delete(target.toPath()); check(target.parentFile.delete())
        Files.createSymbolicLink(target.parentFile.toPath(), outside.toPath())
        failure("session_path_unsafe") { SessionDeletion.delete(rootfs, "project", id) }
        assertEquals("keep", sentinel.readText())
    }

    @Test fun linkedAncestorsIncludingSessionsAreRejected() {
        for (relative in listOf("root", "root/.dsh", "root/.dsh/sessions")) {
            val rootfs = temp.newFolder("rootfs-${relative.count { it == '/' }}")
            val link = File(rootfs, relative)
            check(link.parentFile.isDirectory || link.parentFile.mkdirs())
            val outside = temp.newFolder("outside-${relative.count { it == '/' }}")
            Files.createSymbolicLink(link.toPath(), outside.toPath())
            failure("session_path_unsafe") { SessionDeletion.resolveAndDelete(rootfs, "", id) }
            assertTrue(outside.isDirectory)
        }
    }

    @Test fun nestedDirectoryAndDanglingSymlinksAreUnlinkedNotFollowedOrCounted() {
        val rootfs = temp.newFolder("rootfs")
        val target = session(rootfs)
        val outside = temp.newFolder("outside")
        val sentinel = File(outside, "sentinel").also { it.writeText("keep") }
        Files.createSymbolicLink(File(target, "linked-directory").toPath(), outside.toPath())
        Files.createSymbolicLink(File(target, "linked-file").toPath(), sentinel.toPath())
        Files.createSymbolicLink(File(target, "dangling").toPath(), File(outside, "missing").toPath())
        assertEquals(SessionDeletion.Removed("project", id, 0, 0), SessionDeletion.resolveAndDelete(rootfs, "", id))
        assertFalse(target.exists()); assertEquals("keep", sentinel.readText())
    }

    @Test fun errorsArePathlessAndKeepIncompleteDistinct() {
        assertEquals("session_access_unavailable", SessionDeletion.errorCode(java.nio.file.AccessDeniedException("private-path")))
        assertEquals("session_delete_incomplete", SessionDeletion.errorCode(java.nio.file.DirectoryNotEmptyException("private-path")))
        assertEquals("session_delete_failed", SessionDeletion.errorCode(java.io.IOException("private-path")))
    }

    @Test fun startupInventoryListsValidSessionIdsOnly() {
        val rootfs = temp.newFolder("rootfs")
        val project = File(SessionDeletion.sessionsRoot(rootfs), "project")
        val uuid = "842ba281-53D0-4b65-Be5e-268ed63bd333"
        val valid = listOf(uuid, "Ab".repeat(16), "cd".repeat(20), "EF".repeat(32))
            .flatMap { listOf(it, "session-$it") }
        val invalid = listOf("_mutations", "a".repeat(31), "a".repeat(33), "a".repeat(41), "a".repeat(65), "session-$uuid)")
        (valid + invalid).forEach { check(File(project, it).mkdirs()) }

        assertEquals(mapOf("project" to valid.sorted()), SessionDeletion.list(rootfs))
        valid.forEach { assertEquals("project", SessionDeletion.projectOf(rootfs, it)) }
        (invalid + "../project/$uuid").forEach { assertNull(SessionDeletion.projectOf(rootfs, it)) }
    }
}
