package app.dsh.rootruntime

import app.dsh.runtime.SessionDeletion
import org.json.JSONObject
import java.io.File

/** Bound to the accepted launch, never to a rootfs/home supplied in a deletion request. */
internal class RootSessionOperations private constructor(private val rootfs: File, private val home: SessionDeletion.Home) {
    fun delete(request: JSONObject): SessionDeletion.Removed {
        val keys = request.keys().asSequence().toSet()
        if (keys != setOf("id", "op", "project", "sessionId") || request.optString("op") != "sessionDelete" ||
            request.opt("project") !is String || request.opt("sessionId") !is String) {
            throw SessionDeletion.Failure("session_invalid_request")
        }
        return SessionDeletion.resolveAndDelete(rootfs, request.getString("project"), request.getString("sessionId"), home)
    }

    companion object {
        fun from(plan: RootLaunchPlan): RootSessionOperations? {
            // /usr/bin/env -i assignments end at the guest executable. A command's text is not environment.
            val environment = plan.argv.drop(2).takeWhile { it.matches(Regex("[A-Za-z_][A-Za-z_0-9]*=.*", RegexOption.DOT_MATCHES_ALL)) }
            val guestHome = environment.lastOrNull { it.startsWith("DSH_HOME=") }?.substringAfter('=') ?: SessionDeletion.Home.NORMAL.guestPath
            val home = SessionDeletion.Home.values().firstOrNull { it.guestPath == guestHome } ?: return null
            return RootSessionOperations(File(plan.rootfs), home)
        }
    }
}
