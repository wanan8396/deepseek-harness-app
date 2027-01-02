#include "root_repair.h"
#include <cassert>
#include <iostream>

// Link with -Wl,--wrap=chmod,--wrap=fchmod. Count actual mode-changing
// system-library calls without replacing their real filesystem effects.
namespace {
unsigned pathChmods = 0, descriptorChmods = 0;
dsh::Stat metadata(const char* path) {
    dsh::Stat value{};
    assert(lstat(path, &value) == 0);
    return value;
}
void create(const char* path) {
    const int fd = open(path, O_WRONLY | O_CREAT | O_EXCL, 0600);
    assert(fd >= 0 && close(fd) == 0);
}
}
extern "C" int __real_chmod(const char*, mode_t);
extern "C" int __real_fchmod(int, mode_t);
extern "C" int __wrap_chmod(const char* path, mode_t mode) {
    ++pathChmods;
    return __real_chmod(path, mode);
}
extern "C" int __wrap_fchmod(int fd, mode_t mode) {
    ++descriptorChmods;
    return __real_fchmod(fd, mode);
}

int main(int argc, char** argv) {
    assert(argc == 2 && chdir(argv[1]) == 0 && getuid() == 0);
    const dsh::RestoreOwner restore{10123, 10123};
    create("ordinary");
    assert(chmod("ordinary", 0755) == 0);
    pathChmods = descriptorChmods = 0;
    restore(AT_FDCWD, "ordinary", metadata("ordinary"));
    assert(pathChmods == 0 && descriptorChmods == 0);
    assert((metadata("ordinary").st_mode & 07777) == 0755);
    assert(metadata("ordinary").st_uid == 10123);

    create("set-id");
    assert(chmod("set-id", 06750) == 0);
    pathChmods = descriptorChmods = 0;
    restore(AT_FDCWD, "set-id", metadata("set-id"));
    assert(pathChmods == 1 && descriptorChmods == 0);
    assert((metadata("set-id").st_mode & 07777) == 06750);

    assert(mkdir("ordinary-dir", 0755) == 0);
    int fd = open("ordinary-dir", O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    assert(fd >= 0);
    pathChmods = descriptorChmods = 0;
    restore(fd, nullptr, metadata("ordinary-dir"));
    assert(close(fd) == 0);
    assert(pathChmods == 0 && descriptorChmods == 0);
    assert((metadata("ordinary-dir").st_mode & 07777) == 0755);

    create("outside");
    assert(symlink("outside", "link") == 0);
    pathChmods = descriptorChmods = 0;
    restore(AT_FDCWD, "link", metadata("link"));
    assert(pathChmods == 0 && descriptorChmods == 0);
    assert(metadata("outside").st_uid == 0 && metadata("link").st_uid == 10123);
    std::cout << "Mode syscall checks passed: ordinary file=0 chmod; ordinary directory=0 fchmod; set-id file=1 pinned chmod; symlink=0 chmod\n";
}
