#include <jni.h>
#include "root_repair.h"

extern "C" JNIEXPORT void JNICALL
Java_app_dsh_rootruntime_NativeRootRepair_repairTree(JNIEnv* env, jobject, jstring path, jint uid, jint gid) {
    const char* root = env->GetStringUTFChars(path, nullptr);
    if (!root) return; // JVM has already raised an exception.
    const char* error = nullptr;
    try {
        if (uid < 10000 || gid < 10000 || root[0] != '/' || !root[1]) throw "root_cleanup_path";
        dsh::RepairTree(root, uid).apply(dsh::RestoreOwner{static_cast<uid_t>(uid), static_cast<gid_t>(gid)});
    } catch (const char* message) {
        error = message;
    } catch (...) {
        error = "root_cleanup_failed";
    }
    env->ReleaseStringUTFChars(path, root);
    if (error) env->ThrowNew(env->FindClass("java/io/IOException"), error);
}
