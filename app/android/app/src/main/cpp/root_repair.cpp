#include <jni.h>
#include <android/log.h>
#include <chrono>
#include "root_repair.h"

extern "C" JNIEXPORT void JNICALL
Java_app_dsh_rootruntime_NativeRootRepair_repairTree(JNIEnv* env, jobject, jstring path, jint uid, jint gid) {
    const char* root = env->GetStringUTFChars(path, nullptr);
    if (!root) return; // JVM has already raised an exception.
    const char* error = nullptr;
    try {
        if (uid < 10000 || gid < 10000 || root[0] != '/' || !root[1]) throw "root_cleanup_path";
        const auto begin = std::chrono::steady_clock::now();
        dsh::RepairTree tree(root, uid);
        const auto scanned = std::chrono::steady_clock::now();
        tree.apply(dsh::RestoreOwner{static_cast<uid_t>(uid), static_cast<gid_t>(gid)});
        const auto done = std::chrono::steady_clock::now();
        const auto scanMs = std::chrono::duration_cast<std::chrono::milliseconds>(scanned - begin).count();
        const auto repairMs = std::chrono::duration_cast<std::chrono::milliseconds>(done - scanned).count();
        // Fixed counters only: no guest paths, configuration or command bodies.
        __android_log_print(ANDROID_LOG_INFO, "DSH-RootCleanup",
            "native ownership scan=%lldms restore=%lldms",
            static_cast<long long>(scanMs), static_cast<long long>(repairMs));
    } catch (const char* message) {
        error = message;
    } catch (...) {
        error = "root_cleanup_failed";
    }
    env->ReleaseStringUTFChars(path, root);
    if (error) env->ThrowNew(env->FindClass("java/io/IOException"), error);
}
