#include "root_repair.h"
#include <cassert>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <map>
#include <set>

namespace fs = std::filesystem;
namespace {
constexpr uid_t inspectAll = static_cast<uid_t>(-1);
dsh::Stat metadata(const fs::path& path) {
    dsh::Stat value{};
    assert(lstat(path.c_str(), &value) == 0);
    return value;
}
void file(const fs::path& path) {
    const int fd = open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600);
    assert(fd >= 0 && close(fd) == 0);
}
template<class Work> void rejects(const char* code, Work work) {
    try { work(); } catch (const char* error) { assert(strcmp(error, code) == 0); return; }
    assert(false && "unsafe input accepted");
}
size_t descriptorCount() {
    size_t count = 0;
    DIR* dir = opendir("/proc/self/fd");
    assert(dir);
    while (auto* item = readdir(dir)) if (strcmp(item->d_name, ".") && strcmp(item->d_name, "..")) ++count;
    closedir(dir);
    return count;
}
}

int main(int argc, char** argv) {
    assert(argc == 2 && chdir(argv[1]) == 0);
    const auto descriptors = descriptorCount();
    fs::create_directory("tree");
    std::map<ino_t, std::set<std::string>> expected;
    std::map<ino_t, std::pair<ino_t, std::string>> directoryKeys;
    const auto root = metadata("tree").st_ino;
    directoryKeys[root] = {0, "tree"};
    size_t ordinary = 0;
    for (int i = 0; i < 64; ++i) {
        const auto folder = fs::path("tree") / ("d" + std::to_string(i));
        fs::create_directory(folder);
        const auto inode = metadata(folder).st_ino;
        expected[root].insert(folder.filename().string());
        directoryKeys[inode] = {root, folder.filename().string()};
        for (int j = 0; j < 32; ++j) {
            const auto name = "f" + std::to_string(j);
            file(folder / name);
            expected[inode].insert(name);
            ++ordinary;
        }
    }
    // Repeat complete scans and verify every directory follows its descendants.
    for (int repeat = 0; repeat < 3; ++repeat) {
        std::map<ino_t, std::set<std::string>> visited;
        size_t count = 0, directories = 0;
        dsh::RepairTree("tree", inspectAll).apply([&](int fd, const char* name, const dsh::Stat& entry) {
            if (name) {
                dsh::Stat parent{};
                assert(fstat(fd, &parent) == 0);
                assert(visited[parent.st_ino].insert(name).second);
                ++count;
            } else {
                assert(visited[entry.st_ino] == expected[entry.st_ino]);
                const auto key = directoryKeys.at(entry.st_ino);
                if (key.first) assert(visited[key.first].insert(key.second).second);
                ++directories;
            }
        });
        assert(count == ordinary && directories == 65);
        assert(descriptorCount() == descriptors);
    }

    // Actual chown, aliases crossing directories, mode preservation and non-following.
    file("outside");
    const auto outsideOwner = metadata("outside").st_uid;
    assert(symlink("../outside", "tree/escape") == 0);
    assert(mkfifo("tree/fifo", 0600) == 0);
    assert(chmod("tree/d0/f0", 06750) == 0);
    assert(chmod("tree/d1", 02750) == 0);
    assert(chmod("tree/d2/f0", 0755) == 0);
    for (int i = 1; i < 32; ++i)
        assert(link("tree/d0/f0", ("tree/d" + std::to_string(i) + "/alias").c_str()) == 0);
    const uid_t uid = getuid() == 0 ? 10123 : getuid();
    const gid_t gid = getuid() == 0 ? 10123 : getgid();
    dsh::RepairTree("tree", uid).apply(dsh::RestoreOwner{uid, gid});
    for (const auto& entry : fs::recursive_directory_iterator("tree")) {
        const auto value = metadata(entry.path());
        assert(value.st_uid == uid && value.st_gid == gid);
    }
    assert(metadata("outside").st_uid == outsideOwner);
    assert(S_ISLNK(metadata("tree/escape").st_mode));
    assert((metadata("tree/d0/f0").st_mode & 07777) == 06750);
    assert((metadata("tree/d1").st_mode & 07777) == 02750);
    assert((metadata("tree/d2/f0").st_mode & 07777) == 0755);
    dsh::RepairTree("tree", uid).apply([](int, const char*, const dsh::Stat&) { assert(false); });

    fs::create_directory("external-links");
    file("external-links/ordinary");
    file("external-links/aliased");
    assert(link("external-links/aliased", "external-alias") == 0);
    rejects("root_cleanup_hardlink", [] {
        dsh::RepairTree("external-links", inspectAll).apply([](int, const char*, const dsh::Stat&) { assert(false); });
    });

    fs::create_directory("changed-root");
    file("changed-root/file");
    const dsh::RepairTree beforeReplace("changed-root", inspectAll);
    fs::rename("changed-root", "retired-root");
    fs::create_directory("changed-root");
    rejects("root_cleanup_changed", [&] {
        beforeReplace.apply([](int, const char*, const dsh::Stat&) { assert(false); });
    });
    rejects("fixture_abort", [] {
        dsh::RepairTree("tree", inspectAll).apply([](int, const char*, const dsh::Stat&) { throw "fixture_abort"; });
    });
    assert(descriptorCount() == descriptors);
    std::cout << "Extended repair checks passed: breadth/postorder/alias chown/set-id and ordinary modes/symlink/FIFO/external hardlinks/root replacement/fd release\n";
}
