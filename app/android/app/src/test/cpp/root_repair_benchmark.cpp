#include "root_repair.h"
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <sys/resource.h>

// The caller creates a private fixture. No setup or ownership reset is timed.
int main(int argc, char** argv) {
    if (argc != 2) return 2;
    using Clock = std::chrono::steady_clock;
    const auto start = Clock::now();
    try {
        const dsh::RepairTree tree(argv[1], 10123);
        const auto scanned = Clock::now();
        tree.apply(dsh::RestoreOwner{10123, 10123});
        const auto end = Clock::now();
        const auto ms = [](auto duration) { return std::chrono::duration<double, std::milli>(duration).count(); };
        rusage usage{};
        if (getrusage(RUSAGE_SELF, &usage)) return 3;
        std::cout << "{\"scanMs\":" << ms(scanned - start)
                  << ",\"restoreMs\":" << ms(end - scanned)
                  << ",\"totalMs\":" << ms(end - start)
                  << ",\"maxRssKiB\":" << usage.ru_maxrss << "}\n";
    } catch (const char* error) {
        std::cerr << error << '\n';
        return 1;
    }
}
