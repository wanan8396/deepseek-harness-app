#include "root_repair.h"
#include <cassert>
#include <iostream>

// Run against a fresh, private test directory. Never use a live guest tree.
namespace {
constexpr uid_t allEntries = static_cast<uid_t>(-1);

dsh::Stat inspect(const char* path) {
    dsh::Stat st{};
    assert(lstat(path, &st) == 0);
    return st;
}

void create(const char* path) {
    const int fd = open(path, O_WRONLY | O_CREAT | O_EXCL, 0600);
    assert(fd >= 0 && close(fd) == 0);
}

template<class Work> void rejects(const char* expected, Work work) {
    try { work(); } catch (const char* error) { assert(strcmp(error, expected) == 0); return; }
    assert(false && "unsafe tree was accepted");
}
} // namespace

int main(int argc, char** argv) {
    assert(argc == 2 && chdir(argv[1]) == 0);
    assert(mkdir("guest", 0700) == 0 && mkdir("guest/dir", 0700) == 0);
    create("outside");
    create("guest/file");
    assert(chmod("guest/file", 04750) == 0);
    assert(link("guest/file", "guest/dir/alias") == 0);
    assert(symlink("../outside", "guest/link") == 0);
    assert(mkfifo("guest/fifo", 0600) == 0);
    assert(symlink("guest", "wrong-root") == 0);
    rejects("root_cleanup_path", [] { dsh::RepairTree("wrong-root", allEntries); });

    const dsh::RepairTree initial("guest", allEntries);
    create("guest/dir/new");
    int files = 0, directories = 0;
    initial.apply([&](int, const char* name, const dsh::Stat& entry) {
        if (name) ++files;
        else if (++directories == 1) assert(entry.st_ino == inspect("guest/dir").st_ino);
        else assert(files == 5 && entry.st_ino == inspect("guest").st_ino);
    });
    assert(files == 5 && directories == 2);

    // Non-root CI exercises the same writer with its own uid/gid. On a root
    // device this also checks actual UID changes on a fresh fixture only.
    const uid_t uid = getuid() == 0 ? 10123 : getuid();
    const gid_t gid = getuid() == 0 ? 10123 : getgid();
    initial.apply(dsh::RestoreOwner{uid, gid});
    for (const auto path : {"guest", "guest/dir", "guest/file", "guest/dir/alias", "guest/dir/new", "guest/link", "guest/fifo"}) {
        const auto entry = inspect(path);
        assert(entry.st_uid == uid && entry.st_gid == gid);
    }
    assert(inspect("outside").st_uid == getuid() && S_ISLNK(inspect("guest/link").st_mode));
    assert((inspect("guest/file").st_mode & 07777) == 04750);
    dsh::RepairTree("guest", uid).apply([](int, const char*, const dsh::Stat&) { assert(false); });

    assert(mkdir("unsafe", 0700) == 0);
    create("unsafe/file");
    const dsh::RepairTree beforeLink("unsafe", allEntries);
    assert(link("unsafe/file", "external") == 0);
    const auto noWrites = [](int, const char*, const dsh::Stat&) { assert(false); };
    rejects("root_cleanup_hardlink", [&] { beforeLink.apply(noWrites); });
    rejects("root_cleanup_hardlink", [&] { dsh::RepairTree("unsafe", allEntries).apply(noWrites); });
    std::cout << "Native two-pass repair checks passed\n";
}
