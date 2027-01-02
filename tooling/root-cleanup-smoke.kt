package app.dsh.rootruntime

import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.util.concurrent.TimeUnit

/** Standalone JVM smoke test; compile with the production Gate/Plan/Tree sources.
 *  Uses only a caller-created private directory, never Android namespaces/rootfs.
 */
object RootCleanupSmoke {
    @JvmStatic fun main(args: Array<String>) {
        if (args.firstOrNull() == "child") {
            val plan = RootLaunchPlan.parse(JSONObject(args[1]))
            try {
                RootCleanupGate.recover(plan, 0) { error("repair under live lease") }
                error("ignored live lease")
            } catch (failure: IOException) { check(failure.message == "root_cleanup_busy") }
            println("waiting")
            check(!RootCleanupGate.recover(plan, 5000) { error("repeated scan after exit") })
            return
        }
        val root = File(args.single()).toPath()
        check(Files.isDirectory(root))
        val entries = Files.list(root)
        try { check(!entries.findAny().isPresent) } finally { entries.close() }
        val marker = root.resolve("pending.json").toFile()
        val plan = RootLaunchPlan("/fixture/rootfs", 10123, 10123, marker.path,
            listOf("/usr/bin/env", "-i", "/bin/true"), "/", "fixture-generation")
        fun pending() {
            marker.writeText(JSONObject().put("v", 1).put("rootfs", plan.rootfs)
                .put("appUid", plan.appUid).put("appGid", plan.appGid)
                .put("cleanupId", plan.cleanupId).toString())
            RootCleanupGate.prepare(marker)
        }
        pending()
        var repairs = 0
        check(RootCleanupGate.recover(plan) { repairs++; Files.delete(marker.toPath()) })
        check(!RootCleanupGate.recover(plan) { error("duplicate scan") } && repairs == 1)
        pending()
        try {
            RootCleanupGate.recover(plan) { throw IOException("fixture abort") }
            error("failure swallowed")
        } catch (failure: IOException) { check(failure.message == "fixture abort") }
        check(marker.exists())
        val before = marker.readText()
        try {
            RootCleanupGate.recover(plan.copy(cleanupId = "another-generation")) { error("wrong generation repaired") }
            error("wrong generation accepted")
        } catch (_: IllegalStateException) { }
        check(marker.readText() == before)
        val lease = RootCleanupGate.claim(plan)
        val child = ProcessBuilder(File(System.getProperty("java.home"), "bin/java").path,
            "-cp", System.getProperty("java.class.path"), RootCleanupSmoke::class.java.name,
            "child", plan.json().toString()).redirectError(ProcessBuilder.Redirect.INHERIT).start()
        try {
            check(child.inputStream.bufferedReader().readLine() == "waiting")
            Files.delete(marker.toPath())
            lease.close()
            check(child.waitFor(5, TimeUnit.SECONDS) && child.exitValue() == 0)
        } finally {
            lease.close()
            if (child.isAlive) child.destroyForcibly()
        }
        val outside = Files.createFile(root.resolve("outside"))
        val tree = Files.createDirectory(root.resolve("tree"))
        val folder = Files.createDirectory(tree.resolve("folder"))
        val file = Files.createFile(folder.resolve("file"))
        Files.createLink(tree.resolve("alias"), file)
        Files.createSymbolicLink(tree.resolve("link"), outside)
        fun stat(path: Path): RootRepairTree.Entry {
            val v = Files.readAttributes(path, "unix:dev,ino,uid,nlink,mode,isDirectory,isSymbolicLink", NOFOLLOW_LINKS)
            return RootRepairTree.Entry((v.getValue("dev") as Number).toLong(),
                (v.getValue("ino") as Number).toLong(), (v.getValue("uid") as Number).toInt(),
                (v.getValue("nlink") as Number).toLong(), (v.getValue("mode") as Number).toInt(),
                v.getValue("isDirectory") as Boolean, v.getValue("isSymbolicLink") as Boolean)
        }
        val restored = mutableListOf<Path>()
        RootRepairTree.repair(tree, 10123, ::stat) { path, _ -> restored.add(path) }
        check(restored.last() == tree && restored.indexOf(file) < restored.indexOf(folder))
        check(!restored.contains(outside))
        Files.createLink(root.resolve("external-alias"), file)
        try {
            RootRepairTree.repair(tree, 10123, ::stat) { _, _ -> error("wrote before external link rejection") }
            error("external link accepted")
        } catch (failure: IOException) { check(failure.message == "root_cleanup_hardlink") }
        println("PASS production Kotlin gate: reuse/failure marker/generation/cross-process lease; fallback: postorder/symlink/external hardlink")
    }
}
