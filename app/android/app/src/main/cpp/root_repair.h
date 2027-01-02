#pragma once

#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace dsh {
using Stat = struct stat;

inline void sameEntry(const Stat& before, const Stat& after) {
    if (before.st_dev != after.st_dev || before.st_ino != after.st_ino ||
        (before.st_mode & S_IFMT) != (after.st_mode & S_IFMT)) throw "root_cleanup_changed";
}

// Only the outer supervisor may run this, after the guest namespace is retired.
// The first pass is completed in the constructor, before a writer can be called.
class RepairTree {
    struct CloseDir { void operator()(DIR* dir) const { closedir(dir); } };
    using Stream = std::unique_ptr<DIR, CloseDir>;
    struct Frame {
        int parent;
        std::string name;
        Stat before;
        Stream dir;
    };
    struct Links { nlink_t seen, total; };
    std::unordered_map<ino_t, Links> links;
    std::string root;
    uid_t uid;
    Stat initial{};

    Stat inspect(int parent, const char* name) const {
        Stat st{};
        if (fstatat(parent, name, &st, AT_SYMLINK_NOFOLLOW)) throw "root_cleanup_stat";
        if (st.st_dev != initial.st_dev) throw "root_cleanup_mount";
        return st;
    }

    static Frame enter(int parent, const char* name, const Stat& before) {
        int fd = openat(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
        if (fd < 0) throw "root_cleanup_open";
        Stream stream(fdopendir(fd));
        if (!stream) { close(fd); throw "root_cleanup_open"; }
        Stat opened{};
        if (fstat(fd, &opened)) throw "root_cleanup_stat";
        sameEntry(before, opened);
        return {parent, name, before, std::move(stream)};
    }

    // One open stream per level, no recursion, no allocation per ordinary file.
    // A null name denotes the open directory itself, visited after its children.
    template<class Visit> void walk(Visit visit) const {
        auto current = inspect(AT_FDCWD, root.c_str());
        sameEntry(initial, current);
        std::vector<Frame> stack;
        stack.push_back(enter(AT_FDCWD, root.c_str(), current));
        while (!stack.empty()) {
            auto& top = stack.back();
            const int fd = dirfd(top.dir.get());
            errno = 0;
            dirent* child = readdir(top.dir.get());
            if (!child) {
                if (errno) throw "root_cleanup_read";
                const auto latest = inspect(top.parent, top.name.c_str());
                sameEntry(top.before, latest);
                if (latest.st_uid != uid) visit(fd, nullptr, latest);
                stack.pop_back();
                continue;
            }
            const auto name = child->d_name;
            if (!strcmp(name, ".") || !strcmp(name, "..")) continue;
            const auto entry = inspect(fd, name);
            if (S_ISDIR(entry.st_mode)) stack.push_back(enter(fd, name, entry));
            else if (entry.st_uid != uid) visit(fd, name, entry);
        }
    }

public:
    RepairTree(const char* path, uid_t owner) : root(path), uid(owner) {
        if (lstat(path, &initial) || !S_ISDIR(initial.st_mode)) throw "root_cleanup_path";
        walk([this](int, const char* name, const Stat& st) {
            if (!name || st.st_nlink <= 1) return;
            auto& count = links[st.st_ino];
            if (count.seen && count.total != st.st_nlink) throw "root_cleanup_changed";
            count.total = st.st_nlink;
            if (++count.seen > count.total) throw "root_cleanup_hardlink";
        });
        for (const auto& item : links)
            if (item.second.seen != item.second.total) throw "root_cleanup_hardlink";
    }

    template<class Restore> void apply(Restore restore) const {
        walk([&](int fd, const char* name, const Stat& st) {
            if (name && st.st_nlink > 1) {
                const auto it = links.find(st.st_ino);
                if (it == links.end() || it->second.seen != st.st_nlink) throw "root_cleanup_hardlink";
            }
            restore(fd, name, st);
        });
    }
};

struct RestoreOwner {
    uid_t uid;
    gid_t gid;
    void operator()(int fd, const char* name, const Stat& st) const {
        if (!name) {
            if (fchown(fd, uid, gid)) throw "root_cleanup_directory";
            Stat after{};
            if (fstat(fd, &after)) throw "root_cleanup_stat";
            sameEntry(st, after);
            // Most entries have no set-id bits to clear. Avoid a redundant
            // chmod while retaining the post-chown identity/owner/mode check.
            if ((after.st_mode & 07777) != (st.st_mode & 07777)) {
                if (fchmod(fd, st.st_mode & 07777)) throw "root_cleanup_directory";
                if (fstat(fd, &after)) throw "root_cleanup_stat";
                sameEntry(st, after);
            }
            if (after.st_uid != uid || after.st_gid != gid || (after.st_mode & 07777) != (st.st_mode & 07777))
                throw "root_cleanup_mode";
            return;
        }
        // Pin the observed entry itself, including symlinks. Never open a device
        // for I/O or wait for a FIFO writer.
        const int pin = openat(fd, name, O_PATH | O_NOFOLLOW | O_CLOEXEC);
        if (pin < 0) throw "root_cleanup_open";
        struct Close { int value; ~Close() { close(value); } } guard{pin};
        Stat fresh{};
        if (fstat(pin, &fresh)) throw "root_cleanup_stat";
        sameEntry(st, fresh);
        if (fresh.st_nlink != st.st_nlink || fresh.st_uid != st.st_uid) throw "root_cleanup_changed";
        // Linux AT_EMPTY_PATH is missing from older bionic fcntl.h headers.
        constexpr int emptyPath = 0x1000;
        if (fchownat(pin, "", uid, gid, emptyPath | AT_SYMLINK_NOFOLLOW)) throw "root_cleanup_owner";
        Stat after{};
        if (fstat(pin, &after)) throw "root_cleanup_stat";
        sameEntry(st, after);
        if (!S_ISLNK(fresh.st_mode) && (after.st_mode & 07777) != (fresh.st_mode & 07777)) {
            // chown can strip set-id bits. chmod the pinned inode, not a replaceable name.
            char pinned[64];
            std::snprintf(pinned, sizeof(pinned), "/proc/self/fd/%d", pin);
            if (chmod(pinned, fresh.st_mode & 07777)) throw "root_cleanup_mode";
            if (fstat(pin, &after)) throw "root_cleanup_stat";
            sameEntry(st, after);
        }
        if (after.st_nlink != fresh.st_nlink || after.st_uid != uid || after.st_gid != gid ||
            (after.st_mode & 07777) != (fresh.st_mode & 07777)) throw "root_cleanup_mode";
        Stat named{};
        if (fstatat(fd, name, &named, AT_SYMLINK_NOFOLLOW)) throw "root_cleanup_stat";
        sameEntry(st, named);
    }
};
} // namespace dsh
