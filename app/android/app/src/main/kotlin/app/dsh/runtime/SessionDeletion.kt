package app.dsh.runtime

import java.io.File
import java.io.IOException
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes

/** Fixed-profile, single-session deletion; no caller-supplied filesystem paths. */
object SessionDeletion {
    enum class Home(val guestPath: String) {
        NORMAL("/root/.dsh"), SAFE("/var/lib/dsh-app/safe-mode/home");
    }

    private val SESSION_ID = Regex(
        "^(?:session-)?(?:" +
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}" +
            "|[0-9a-fA-F]{32}|[0-9a-fA-F]{40}|[0-9a-fA-F]{64}" +
            ")$",
    )

    class Failure(val code: String) : IOException(code)
    data class Removed(val project: String, val sessionId: String, val bytes: Long, val files: Int)

    fun sessionsRoot(rootfs: File, home: Home = Home.NORMAL): File =
        File(rootfs, home.guestPath.removePrefix("/") + "/sessions")

    internal fun validProject(project: String): Boolean =
        // JSONL projectKey is ASCII and bounded to a 255-byte path component.
        project.isNotEmpty() && project.length <= 255 && !project.startsWith(".") &&
            '/' !in project && '\\' !in project && '\u0000' !in project

    fun validateRequest(project: String, sessionId: String) {
        if (project.isNotEmpty() && !validProject(project)) throw Failure("session_project_invalid")
        if (!SESSION_ID.matches(sessionId)) throw Failure("session_id_invalid")
    }

    /** Only stable codes cross the App bridge or privileged pipe, never exception paths. */
    fun errorCode(error: Throwable): String = when (error) {
        is Failure -> error.code
        is java.nio.file.AccessDeniedException, is SecurityException -> "session_access_unavailable"
        is java.nio.file.DirectoryNotEmptyException -> "session_delete_incomplete"
        else -> "session_delete_failed"
    }

    private fun directory(path: Path): Boolean = try {
        Files.readAttributes(path, BasicFileAttributes::class.java, NOFOLLOW_LINKS).isDirectory
    } catch (_: java.nio.file.NoSuchFileException) { false }

    /** Check every ancestor, not only the final sessions directory. */
    private fun checkedRoot(rootfs: File, home: Home): Path {
        if (Files.isSymbolicLink(rootfs.toPath())) throw Failure("session_path_unsafe")
        var path = rootfs.canonicalFile.toPath()
        for (part in (home.guestPath.removePrefix("/") + "/sessions").split('/')) {
            path = path.resolve(part)
            if (Files.isSymbolicLink(path)) throw Failure("session_path_unsafe")
            if (!directory(path)) throw Failure("sessions_unavailable")
        }
        return path
    }

    fun list(rootfs: File, home: Home = Home.NORMAL): Map<String, List<String>> {
        if (!sessionsRoot(rootfs, home).exists()) return emptyMap()
        val root = checkedRoot(rootfs, home)
        val out = sortedMapOf<String, List<String>>()
        Files.newDirectoryStream(root).use { projects ->
            for (project in projects) {
                val name = project.fileName.toString()
                if (!validProject(name) || !directory(project)) continue
                val ids = Files.newDirectoryStream(project).use { entries ->
                    entries.filter { Files.isDirectory(it, NOFOLLOW_LINKS) && SESSION_ID.matches(it.fileName.toString()) }
                        .map { it.fileName.toString() }.sorted()
                }
                if (ids.isNotEmpty()) out[name] = ids
            }
        }
        return out
    }

    fun projectOf(rootfs: File, sessionId: String, home: Home = Home.NORMAL): String? {
        if (!SESSION_ID.matches(sessionId)) return null
        val root = checkedRoot(rootfs, home)
        var owner: String? = null
        Files.newDirectoryStream(root).use { projects ->
            for (project in projects) {
                if (!validProject(project.fileName.toString()) || !directory(project)) continue
                val target = project.resolve(sessionId)
                if (Files.isSymbolicLink(target)) throw Failure("session_path_unsafe")
                if (!directory(target)) continue
                if (owner != null) throw Failure("session_ambiguous")
                owner = project.fileName.toString()
            }
        }
        return owner
    }

    /** Project is an optional stale UI hint. Resolve the id in the current profile on every request. */
    fun resolveAndDelete(rootfs: File, project: String, sessionId: String, home: Home = Home.NORMAL): Removed {
        validateRequest(project, sessionId)
        val owner = projectOf(rootfs, sessionId, home) ?: throw Failure("session_unknown")
        return delete(rootfs, owner, sessionId, home)
    }

    fun delete(rootfs: File, project: String, sessionId: String, home: Home = Home.NORMAL): Removed {
        validateRequest(project, sessionId)
        if (!validProject(project)) throw Failure("session_project_invalid")
        val root = checkedRoot(rootfs, home)
        val projectDir = root.resolve(project)
        if (Files.isSymbolicLink(projectDir)) throw Failure("session_path_unsafe")
        if (!directory(projectDir)) throw Failure("session_project_unknown")
        val target = projectDir.resolve(sessionId)
        if (Files.isSymbolicLink(target)) throw Failure("session_path_unsafe")
        if (!directory(target)) throw Failure("session_unknown")
        val projectReal = projectDir.toRealPath()
        val targetReal = target.toRealPath()
        if (projectReal.parent != root || targetReal.parent != projectReal) throw Failure("session_path_unsafe")

        var files = 0
        var bytes = 0L
        // walkFileTree does not follow symlinks: even statistics must not inspect their targets.
        Files.walkFileTree(target, object : SimpleFileVisitor<Path>() {
            override fun preVisitDirectory(dir: Path, attrs: BasicFileAttributes): FileVisitResult {
                if (!dir.toRealPath().startsWith(targetReal)) throw Failure("session_path_unsafe")
                return FileVisitResult.CONTINUE
            }
            override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
                if (attrs.isRegularFile) { files++; bytes += attrs.size() }
                Files.delete(file)
                return FileVisitResult.CONTINUE
            }
            override fun postVisitDirectory(dir: Path, error: IOException?): FileVisitResult {
                if (error != null) throw error
                Files.delete(dir)
                return FileVisitResult.CONTINUE
            }
        })
        if (Files.exists(target, NOFOLLOW_LINKS)) throw Failure("session_delete_incomplete")
        return Removed(project, sessionId, bytes, files)
    }
}
