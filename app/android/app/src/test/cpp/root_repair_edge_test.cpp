#include "root_repair.h"
#include <cassert>
#include <filesystem>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

namespace fs = std::filesystem;
namespace {
dsh::Stat metadata(const fs::path& path) {
    dsh::Stat value{};
    assert(lstat(path.c_str(), &value) == 0);
    return value;
}

void create(const fs::path& path, mode_t mode = 0600) {
    const int fd = open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL, mode);
    assert(fd >= 0 && close(fd) == 0);
    assert(chmod(path.c_str(), mode) == 0);
}

size_t descriptorCount() {
    size_t count = 0;
    DIR* dir = opendir("/proc/self/fd");
    assert(dir);
    while (auto* item = readdir(dir))
        if (strcmp(item->d_name, ".") && strcmp(item->d_name, "..")) ++count;
    closedir(dir);
    return count;
}

template<class Work> void rejects(const char* code, Work work) {
    try { work(); } catch (const char* error) { assert(strcmp(error, code) == 0); return; }
    assert(false && "unsafe input accepted");
}
} // namespace

int main(int argc, char** argv) {
    assert(argc == 2 && chdir(argv[1]) == 0 && getuid() == 0);
    const auto descriptors = descriptorCount();
    const uid_t owner = 10123;
    const gid_t group = 10123;

    // Entries already owned by the app are not passed to the restore visitor.
    fs::create_directory("mixed");
    fs::create_directory("mixed/appdir");
    fs::create_directory("mixed/rootdir");
    create("mixed/appfile");
    create("mixed/rootfile");
    assert(chown("mixed/appdir", owner, group) == 0);
    assert(chown("mixed/appfile", owner, group) == 0);
    assert(chown("mixed/rootdir", 0, 0) == 0);
    assert(chown("mixed/rootfile", 0, 0) == 0);
    std::map<ino_t, std::string> directories;
    directories[metadata("mixed").st_ino] = "mixed";
    directories[metadata("mixed/appdir").st_ino] = "appdir";
    directories[metadata("mixed/rootdir").st_ino] = "rootdir";
    std::set<std::string> visited;
    dsh::RepairTree("mixed", owner).apply([&](int, const char* name, const dsh::Stat& entry) {
        if (name) visited.insert(name);
        else visited.insert(directories.at(entry.st_ino));
    });
    assert(visited.count("rootfile") == 1 && visited.count("rootdir") == 1);
    assert(visited.count("mixed") == 1);
    assert(visited.count("appfile") == 0 && visited.count("appdir") == 0);
    dsh::RepairTree("mixed", owner).apply(dsh::RestoreOwner{owner, group});
    assert(metadata("mixed/rootfile").st_uid == owner);
    assert(metadata("mixed/rootdir").st_uid == owner);
    assert(metadata("mixed/appfile").st_uid == owner);

    // Unusual names, empty directories and deep nesting are traversed without
    // pathname concatenation inside the walker.
    fs::create_directory("special");
    fs::create_directory("special/empty");
    const std::vector<std::string> names = {"with space", "line\nbreak", "文件", std::string(250, 'a')};
    for (const auto& name : names) create(fs::path("special") / name);
    fs::path deep = "special";
    for (int i = 0; i < 100; ++i) {
        deep /= "d";
        fs::create_directory(deep);
    }
    create(deep / "leaf");
    dsh::RepairTree("special", owner).apply(dsh::RestoreOwner{owner, group});
    for (const auto& name : names) assert(metadata(fs::path("special") / name).st_uid == owner);
    assert(metadata("special/empty").st_uid == owner);
    assert(metadata(deep / "leaf").st_uid == owner);

    // chown clears set-id bits on files and may clear them on directories.
    // Sticky and ordinary permission bits must remain intact.
    fs::create_directory("modes");
    create("modes/setuid", 04755);
    create("modes/setgid", 02755);
    fs::create_directory("modes/sticky");
    fs::create_directory("modes/setgid-dir");
    assert(chmod("modes/sticky", 01777) == 0);
    assert(chmod("modes/setgid-dir", 02755) == 0);
    dsh::RepairTree("modes", owner).apply(dsh::RestoreOwner{owner, group});
    assert((metadata("modes/setuid").st_mode & 07777) == 04755);
    assert((metadata("modes/setgid").st_mode & 07777) == 02755);
    assert((metadata("modes/sticky").st_mode & 07777) == 01777);
    assert((metadata("modes/setgid-dir").st_mode & 07777) == 02755);

    // Symlinks to files and directories are pinned and chowned themselves;
    // their targets must not be followed or modified.
    fs::create_directory("outside-dir");
    create("outside-dir/target", 0640);
    assert(chmod("outside-dir", 0750) == 0);
    fs::create_directory("links");
    create("links/inside");
    assert(symlink("../outside-dir", "links/dir-link") == 0);
    assert(symlink("../outside-dir/target", "links/file-link") == 0);
    dsh::RepairTree("links", owner).apply(dsh::RestoreOwner{owner, group});
    assert(metadata("outside-dir").st_uid == 0 && (metadata("outside-dir").st_mode & 07777) == 0750);
    assert(metadata("outside-dir/target").st_uid == 0 && (metadata("outside-dir/target").st_mode & 07777) == 0640);
    assert(metadata("links/dir-link").st_uid == owner && S_ISLNK(metadata("links/dir-link").st_mode));
    assert(metadata("links/file-link").st_uid == owner && S_ISLNK(metadata("links/file-link").st_mode));

    // An exception from the restore visitor must unwind every open directory.
    fs::create_directory("abort");
    create("abort/file");
    rejects("fixture_abort", [] {
        dsh::RepairTree("abort", 10123).apply([](int, const char*, const dsh::Stat&) {
            throw "fixture_abort";
        });
    });

    // A new file created between the constructor and apply is still restored.
    fs::create_directory("between");
    create("between/old");
    const dsh::RepairTree beforeNew("between", owner);
    create("between/new");
    beforeNew.apply(dsh::RestoreOwner{owner, group});
    assert(metadata("between/new").st_uid == owner);

    assert(descriptorCount() == descriptors);
    std::cout << "Edge repair checks passed: app-owned skip, special/deep/empty names, set-id/sticky modes, symlink targets, exception unwind, between-pass new file\n";
}
