#!/usr/bin/env python3
"""Build an unpatched official DSH payload over a verified, immutable system seed.

The seed supplies only the unchanged Ubuntu/Python/Node/pnpm system. No installed
phone filesystem or user home is used. The official npm prefix is installed from
runtime/locks with Linux/ABI optional dependencies before invoking this builder.
The original output remains separate until its archive and metadata are verified.
"""
from __future__ import annotations

import argparse
import copy
import lzma
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import posixpath
import shutil
import tarfile
import re
import subprocess
import zipfile
from collections import Counter

ROOT = Path(__file__).resolve().parents[1]
EPOCH = 1767225600
OFFICIAL_VERSION = "0.4.0-alpha.1"
NODE_VERSION = "24.22.3"
ENGINE_PATHS = [
    "opt/dsh", "opt/node", "etc/dsh-app",
    "etc/profile.d/dsh-app.sh", "usr/local/lib/node_modules/pnpm",
    "usr/local/bin/dsh", "usr/local/bin/node", "usr/local/bin/npm", "usr/local/bin/npx",
    "usr/local/bin/corepack", "usr/local/bin/pnpm", "usr/local/bin/pnpx", "usr/local/bin/pn", "usr/local/bin/pnx",
]


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def tree_member(name: str, prefix: str) -> bool:
    return name == prefix or name.startswith(prefix + "/")


def check_member(name: str) -> str:
    # Never silently reinterpret an absolute or escaping archive member.
    if name.startswith("/") or "\\" in name:
        raise ValueError(f"Invalid archive path: {name}")
    while name.startswith("./"):
        name = name[2:]
    name = name.rstrip("/")
    if not name or name == "." or posixpath.normpath(name) != name or ".." in name.split("/"):
        raise ValueError(f"Invalid archive path: {name}")
    return name


def official_identity(prefix: Path) -> dict:
    package = read_json(prefix / "node_modules/@deepseek-ai/dsh/package.json")
    if package.get("name") != "@deepseek-ai/dsh" or package.get("version") != OFFICIAL_VERSION:
        raise ValueError("The prefix is not the pinned official DSH release")
    expected = ROOT / f"runtime/locks/dsh-{OFFICIAL_VERSION}/package-lock.json"
    if sha256(expected) != sha256(prefix / "package-lock.json"):
        raise ValueError("The prefix lock differs from the committed official lock input")
    return {"name": package["name"], "version": package["version"],
            "registry": "https://registry.npmjs.org/", "lockSha256": sha256(expected)}


def verified_seed(seed_path: Path, identity_path: Path) -> tuple[dict, dict]:
    """Bind extracted assets to an independently pinned immutable APK/archive."""
    identity = read_json(identity_path)
    if identity.get("schema") != 1 or identity.get("kind") not in ("immutable-apk", "immutable-archive"):
        raise ValueError("Expected an explicit immutable seed identity")
    if sha256(seed_path) != identity.get("manifestSha256"):
        raise ValueError("Seed manifest checksum mismatch")
    seed = read_json(seed_path)
    descriptor = seed.get("upgrade", {})
    if (descriptor.get("schema") != 1 or not re.fullmatch(r"[0-9a-f]{64}", descriptor.get("baseId", "")) or
            descriptor.get("baseId") != identity.get("baseId") or
            not isinstance(descriptor.get("paths"), list) or
            any(p not in descriptor["paths"] for p in ENGINE_PATHS)):
        raise ValueError("Seed identity/engine upgrade contract mismatch")
    # Official seeds already use the current exact contract. A legacy immutable
    # seed may contain retired slots, which are never forwarded to new output.
    if seed.get("engineDistribution") == "official-unmodified" and descriptor["paths"] != ENGINE_PATHS:
        raise ValueError("Official seed must carry exactly the 14 engine paths")
    rootfs_name = check_member(seed["rootfs"])
    if "/" in rootfs_name:
        raise ValueError("Seed rootfs must be a sibling archive")
    archive = seed_path.parent / rootfs_name
    if (archive.stat().st_size != seed["rootfsBytes"] or sha256(archive) != seed["rootfsSha256"] or
            identity.get("rootfsSha256") != seed["rootfsSha256"]):
        raise ValueError("System seed checksum/size mismatch")
    source = Path(identity["source"])
    if sha256(source) != identity.get("sha256"):
        raise ValueError("Immutable seed source checksum mismatch")
    if identity["kind"] == "immutable-apk":
        with zipfile.ZipFile(source) as apk:
            if apk.read("assets/runtime/manifest.json") != seed_path.read_bytes():
                raise ValueError("Seed manifest differs from immutable APK")
            # Archive hash is checked above; bind the APK member as well.
            with apk.open("assets/runtime/" + rootfs_name) as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != seed["rootfsSha256"]:
                    raise ValueError("Seed archive differs from immutable APK")
            for name, metadata in seed["jniLibs"].items():
                data = apk.read("lib/" + seed["abi"] + "/" + check_member(name))
                if len(data) != metadata["bytes"] or hashlib.sha256(data).hexdigest() != metadata["sha256"]:
                    raise ValueError(f"Seed JNI differs from immutable APK: {name}")
    elif source.resolve() != archive.resolve():
        raise ValueError("Immutable archive identity must name the seed archive")
    return seed, identity


def verified_node(prefix: Path, archive: Path, shasums: Path) -> dict:
    """Verify the complete replacement tree against Node's official archive."""
    filename = f"node-v{NODE_VERSION}-linux-arm64.tar.xz"
    matches = [line.split()[0] for line in shasums.read_text().splitlines()
               if line.split()[-1:] == [filename]]
    if archive.name != filename or len(matches) != 1 or sha256(archive) != matches[0]:
        raise ValueError("Official Node archive/SHASUMS256 mismatch")
    expected = set()
    with tarfile.open(archive, "r:xz") as tar:
        for member in tar:
            name = check_member(member.name)
            parts = name.split("/", 1)
            if parts[0] != f"node-v{NODE_VERSION}-linux-arm64":
                raise ValueError("Unexpected Node archive root")
            if len(parts) == 1:
                continue
            rel = parts[1]
            expected.add(rel)
            path = prefix / rel
            if not member.issym() and (path.stat().st_mode & 0o777) != (member.mode & 0o777):
                raise ValueError(f"Node mode mismatch: {rel}")
            if member.issym():
                validate_link(rel, member.linkname)
                if not path.is_symlink() or os.readlink(path) != member.linkname:
                    raise ValueError(f"Node symlink mismatch: {rel}")
            elif member.isdir():
                if path.is_symlink() or not path.is_dir():
                    raise ValueError(f"Node directory mismatch: {rel}")
            elif member.isreg():
                if path.is_symlink() or not path.is_file() or path.stat().st_size != member.size:
                    raise ValueError(f"Node file mismatch: {rel}")
                if sha256(path) != hashlib.file_digest(tar.extractfile(member), "sha256").hexdigest():
                    raise ValueError(f"Node file checksum mismatch: {rel}")
            else:
                raise ValueError(f"Unexpected Node archive type: {rel}")
    if {p.relative_to(prefix).as_posix() for p in prefix.rglob("*")} != expected:
        raise ValueError("Node prefix has extra or missing files")
    version = subprocess.check_output([str(prefix / "bin/node"), "--version"], text=True).strip()
    if version != "v" + NODE_VERSION:
        raise ValueError("Replacement Node version mismatch")
    return {"version": NODE_VERSION, "archive": filename, "archiveSha256": matches[0],
            "shasumsSha256": sha256(shasums), "source": f"https://nodejs.org/dist/v{NODE_VERSION}/{filename}"}


def validate_link(name: str, link: str):
    resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), link))
    if link.startswith("/") or "\\" in link or resolved == ".." or resolved.startswith("../"):
        raise ValueError(f"Invalid symbolic link: {name}")


def describe_official_manifest(seed: dict, prefix: Path, node_version: str = NODE_VERSION) -> dict:
    identity = official_identity(prefix)
    descriptor = seed.get("upgrade")
    if not isinstance(descriptor, dict) or descriptor.get("schema") != 1:
        raise ValueError("The verified system seed must carry the engine-upgrade contract")
    # Keep the seed's verified system identity, not its retired mutation slots.
    if (not isinstance(descriptor.get("baseId"), str) or
            not isinstance(descriptor.get("paths"), list) or
            any(path not in descriptor["paths"] for path in ENGINE_PATHS)):
        raise ValueError("Unexpected engine upgrade path contract")
    upgrade = copy.deepcopy(descriptor)
    upgrade["paths"] = list(ENGINE_PATHS)
    runtime = {
        "runtimeVersion": f"r20-official-dsh{OFFICIAL_VERSION}-node{node_version}-{identity['lockSha256'][:12]}",
        "abi": seed["abi"], "dshVersion": OFFICIAL_VERSION,
        "nodeVersion": node_version, "pnpmVersion": seed["pnpmVersion"],
        "ubuntuVersion": seed["ubuntuVersion"], "prootVersion": seed["prootVersion"],
        "engineDistribution": "official-unmodified",
        "capabilities": {"legacyBridge": False, "enginePatches": False},
        "officialPackage": identity, "upgrade": upgrade,
    }
    return runtime


def overlay(runtime: dict) -> dict[str, tuple[str, int, bytes | str]]:
    info = (json.dumps(runtime, ensure_ascii=False, indent=2) + "\n").encode()
    return {
        "etc/dsh-app": ("dir", 0o755, b""),
        "etc/dsh-app/runtime.json": ("file", 0o644, info),
        "usr/local/bin/dsh": ("file", 0o755, (
            "#!/bin/sh\n"
            "# DeepSeek Assistant: invoke the unmodified official npm CLI.\n"
            "exec /opt/node/bin/node /opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js \"$@\"\n"
        ).encode()),
    }


def copy_seed_licenses(provenance: dict, output: Path) -> dict:
    hashes = {}
    if provenance["kind"] == "immutable-apk":
        with zipfile.ZipFile(provenance["source"]) as apk:
            for name in apk.namelist():
                if not name.startswith("assets/runtime/licenses/") or name.endswith("/"):
                    continue
                name = check_member(name)
                data = apk.read(name)
                destination = output / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(data)
                hashes[name] = hashlib.sha256(data).hexdigest()
    return hashes


def launch(seed: dict) -> dict:
    value = copy.deepcopy(seed["launch"])
    expected = "exec /usr/local/bin/dsh web --patch /etc/dsh-app/dsh-web.patch.yml"
    hits = 0
    for i, arg in enumerate(value["argv"]):
        if expected in arg:
            value["argv"][i] = arg.replace(expected, "exec /usr/local/bin/dsh web")
        if "exec /usr/local/bin/dsh web" in value["argv"][i]:
            hits += 1
    if hits != 1:
        raise ValueError("The seed must have one known DSH launch command")
    if any("--patch" in arg or "--import=" in arg for arg in value["argv"]):
        raise ValueError("An engine patch or legacy preload remained in official launch")
    return value


def source_module():
    # Load only pure artifact helpers, never the legacy patched runtime CLI.
    spec = importlib.util.spec_from_file_location("runtime_artifacts", ROOT / "runtime/lib/runtime_artifacts.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def build(seed_path: Path, prefix: Path, output: Path, work: Path, *,
          seed_identity: Path, node_prefix: Path, node_archive: Path, node_shasums: Path) -> dict:
    seed, provenance = verified_seed(seed_path, seed_identity)
    node_identity = verified_node(node_prefix, node_archive, node_shasums)
    runtime = describe_official_manifest(seed, prefix, node_identity["version"])
    archive = seed_path.parent / seed["rootfs"]
    if seed["abi"] != "arm64-v8a":
        raise ValueError("This builder currently validates Linux ARM64 only")
    if output.resolve() == seed_path.parent.parent.parent.resolve():
        raise ValueError("Build into a separate output, not over the seed")
    output.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    base_tar = work / "system-seed.tar"
    excluded = ("opt/dsh", "opt/dsh-go", "opt/node", "etc/dsh-app")
    # Verify native inputs before doing the expensive archive write. No fallback
    # to an unrelated checkout or an installed phone library is permitted.
    native_source = seed_path.parents[2] / "jniLibs"
    for name, metadata in seed["jniLibs"].items():
        if "/" in check_member(name):
            raise ValueError("JNI name must be a basename")
        native_file = native_source / seed["abi"] / name
        if native_file.is_symlink() or native_file.stat().st_size != metadata["bytes"] or sha256(native_file) != metadata["sha256"]:
            raise ValueError(f"Native system seed checksum mismatch: {name}")
    # A sequential pass never loads the whole rootfs in memory or follows links.
    with tarfile.open(archive, "r|*") as source, tarfile.open(base_tar, "w", format=tarfile.GNU_FORMAT) as target:
        seen = set()
        for member in source:
            name = check_member(member.name)
            if name in seen:
                raise ValueError(f"Duplicate seed archive member: {name}")
            seen.add(name)
            member.name = name
            if seed.get("engineDistribution") == "official-unmodified" and tree_member(name, "opt/dsh-go"):
                raise ValueError("Official seed contains a retired tree outside the 14 upgrade paths")
            if any(tree_member(name, p) for p in excluded) or name == "usr/local/bin/dsh":
                continue
            if not (member.isdir() or member.isreg() or member.issym()):
                raise ValueError(f"Unexpected system seed member type: {name}")
            target.addfile(member, source.extractfile(member) if member.isreg() else None)
    helpers = source_module()
    entries = {}  # name -> ('base' | 'prefix' | 'overlay', metadata)
    dropped = Counter()
    package_files = {}
    with tarfile.open(base_tar, "r:") as base:
        for member in base.getmembers():
            entries[member.name] = ("base", member)
        for path in sorted(node_prefix.rglob("*")):
            rel = path.relative_to(node_prefix).as_posix()
            name = "opt/node/" + rel
            if path.is_symlink():
                entries[name] = ("overlay", ("symlink", 0o777, os.readlink(path)))
            elif path.is_dir():
                entries[name] = ("overlay", ("dir", path.stat().st_mode & 0o777, b""))
            else:
                entries[name] = ("prefix", (path, path.stat().st_mode & 0o777))
        for path in sorted(prefix.rglob("*")):
            if not path.is_file() and not path.is_symlink():
                continue
            rel = path.relative_to(prefix).as_posix()
            if rel.startswith("node_modules/.bin/"):
                continue  # npm Windows command wrappers are not Linux executables.
            reason = helpers.dsh_drop_reason(rel, seed["abi"], True)
            if reason:
                dropped[reason] += path.stat().st_size
                continue
            if path.is_symlink():
                validate_link(rel, os.readlink(path))
                if not path.resolve().is_relative_to(prefix.resolve()):
                    raise ValueError(f"External npm prefix link: {rel}")
                entries["opt/dsh/" + rel] = ("overlay", ("symlink", 0o777, os.readlink(path)))
                continue
            with path.open("rb") as stream:
                magic = stream.read(4)
            mode = 0o644
            if magic == b"\x7fELF":
                summary = helpers.elf_summary(path.read_bytes())
                if summary["e_machine"] != 183 or summary["musl"]:
                    dropped["foreign-native"] += path.stat().st_size
                    continue
                if summary["type"] in ("EXEC", "DYN") and not rel.endswith((".so", ".node")):
                    mode = 0o755
            if rel.endswith(".sh") or path.name == "spawn-helper" or "/bin/" in rel:
                mode = 0o755
            entries["opt/dsh/" + rel] = ("prefix", (path, mode))
            # Inventory every shipped official package file, including package metadata.
            if rel.startswith("node_modules/@deepseek-ai/dsh/"):
                package_files[rel] = sha256(path)
        for name, value in overlay(runtime).items():
            entries[name] = ("overlay", value)
        for name in list(entries):
            parent = posixpath.dirname(name)
            while parent and parent not in entries:
                entries[parent] = ("overlay", ("dir", 0o755, b""))
                parent = posixpath.dirname(parent)
        final = output / "assets/runtime/rootfs-arm64-v8a.tar.xz"
        final.parent.mkdir(parents=True, exist_ok=True)
        temporary = final.with_suffix(final.suffix + ".tmp")
        counts = Counter()
        uncompressed = 0
        with lzma.open(temporary, mode="wb", preset=3) as zipped:
            with tarfile.open(fileobj=zipped, mode="w|", format=tarfile.GNU_FORMAT) as tar:
                for name in sorted(entries, key=lambda n: n.split("/")):
                    origin, value = entries[name]
                    member = tarfile.TarInfo(name)
                    member.uid = member.gid = 0
                    member.uname = member.gname = "root"
                    member.mtime = EPOCH
                    data = None
                    if origin == "base":
                        original = value
                        member.mode = original.mode
                        member.type = original.type
                        member.linkname = original.linkname
                        member.size = original.size
                        if member.isreg():
                            data = base.extractfile(original)
                    elif origin == "prefix":
                        path, member.mode = value
                        member.size = path.stat().st_size
                        data = path.open("rb")
                    else:
                        kind, member.mode, payload = value
                        if kind == "dir":
                            member.type = tarfile.DIRTYPE
                        elif kind == "symlink":
                            member.type = tarfile.SYMTYPE
                            member.linkname = payload
                        else:
                            member.size = len(payload)
                            data = io.BytesIO(payload)
                    # No member may be written beneath a symlink or non-directory.
                    parent = posixpath.dirname(name)
                    while parent:
                        parent_kind, parent_value = entries[parent]
                        is_dir = parent_value.isdir() if parent_kind == "base" else parent_kind == "overlay" and parent_value[0] == "dir"
                        if not is_dir:
                            raise ValueError(f"Member below non-directory: {name}")
                        parent = posixpath.dirname(parent)
                    if member.issym():
                        validate_link(name, member.linkname)
                    counts["dir" if member.isdir() else "symlink" if member.issym() else "file"] += 1
                    uncompressed += member.size
                    try:
                        tar.addfile(member, data)
                    finally:
                        if data is not None:
                            data.close()
        os.replace(temporary, final)
    manifest = copy.deepcopy(seed)
    for name in ("dshPatches", "dshGoBridge", "directEngine", "pluginRegistries"):
        manifest.pop(name, None)
    manifest.update(runtime)
    manifest.update({"rootfs": final.name, "rootfsFormat": "tar.xz", "rootfsSha256": sha256(final),
                     "rootfsBytes": final.stat().st_size, "uncompressedBytes": uncompressed,
                     "entries": dict(counts), "launch": launch(seed),
                     "archiveNotes": "GNU tar, parent-before-child, regular files/directories/relative symlinks only; system seed unchanged outside exact engine trees",
                     "build": {"systemSeedSha256": seed["rootfsSha256"], "systemSeedManifestSha256": sha256(seed_path),
                                "systemSeedIdentity": provenance, "node": node_identity,
                                "officialLockSha256": runtime["officialPackage"]["lockSha256"],
                               "sourceDateEpoch": EPOCH, "npmPlatform": "linux", "npmCpu": "arm64", "npmLibc": "glibc"}})
    manifest.pop("tarBytes", None)
    manifest.pop("tarSha256", None)
    (final.parent / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    for name in seed["jniLibs"]:
        native_output = output / "jniLibs" / seed["abi"] / name
        native_output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(native_source / seed["abi"] / name, native_output)
    license_hashes = copy_seed_licenses(provenance, output)
    report = {"runtime": runtime, "rootfsSha256": manifest["rootfsSha256"], "rootfsBytes": manifest["rootfsBytes"],
              "entries": dict(counts), "droppedBytes": dict(dropped), "officialCliFileHashes": package_files,
              "build": manifest["build"], "runtimeLicenseFileHashes": license_hashes,
              "legacyRuntimeCodeIncluded": False}
    (output / "official-runtime-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--version', action='version', version=OFFICIAL_VERSION)
    parser.add_argument("--seed-manifest", type=Path, required=True)
    parser.add_argument("--official-prefix", type=Path, required=True)
    parser.add_argument("--seed-identity", type=Path, required=True)
    parser.add_argument("--node-prefix", type=Path, required=True)
    parser.add_argument("--node-archive", type=Path, required=True)
    parser.add_argument("--node-shasums", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--work", type=Path, required=True)
    args = parser.parse_args()
    report = build(args.seed_manifest, args.official_prefix, args.output, args.work,
                   seed_identity=args.seed_identity, node_prefix=args.node_prefix,
                   node_archive=args.node_archive, node_shasums=args.node_shasums)
    print(json.dumps({k: report[k] for k in ("rootfsSha256", "rootfsBytes", "entries", "legacyRuntimeCodeIncluded")}, indent=2))


if __name__ == "__main__":
    main()
