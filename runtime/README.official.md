# Official DSH runtime payload

The r20 builder packages **unmodified `@deepseek-ai/dsh@0.4.0-rc.1`**, the first
official release candidate (not a stable release), with **official Node 24.22.3 /
Linux ARM64 / glibc**. The package's Node requirement is
`^24.22.3 || >=26.13.1`; the CLI entry remains `lib/bin.js`. A version-string
change alone is not an upgrade. Old dependency locks remain historical inputs.

## Inputs and reproducibility

1. Download `node-v24.22.3-linux-arm64.tar.xz` and `SHASUMS256.txt` from
   <https://nodejs.org/dist/v24.22.3/>. Check the exact archive's SHA256 before
   extraction. Keep the downloaded originals. Never replace the host/global Node.
2. Copy `runtime/locks/dsh-0.4.0-rc.1/{package.json,package-lock.json}` into an
   empty staging `PREFIX`. Install using the new Node, including optional packages
   and native install hooks. Put the new Node **first** in this process's PATH so
   hooks invoking `node` use the same version. Use a new, empty HOME/DSH_HOME:

   ```sh
   export PATH="NODE_PREFIX/bin:$PATH"
   export HOME="BUILD/runtime-install-home"
   export DSH_HOME="$HOME/.dsh"
   NODE_PREFIX/bin/node NODE_PREFIX/lib/node_modules/npm/bin/npm-cli.js ci \
     --prefix PREFIX --os=linux --cpu=arm64 --libc=glibc \
     --no-audit --no-fund --foreground-scripts \
     --registry=https://registry.npmjs.org/
   ```

   `--ignore-scripts` is appropriate only for cross-platform staging. Real ARM64
   validation must run hooks and load the native modules. Do not force compilation
   when the official packages supply matching Node-API prebuilds.
3. Supply an immutable build archive or a previously verified APK, never the
   installed phone rootfs. Extract `assets/runtime/*` plus the matching APK
   `lib/arm64-v8a/*` into `SEED/jniLibs/arm64-v8a/*`. Pin the source APK/archive
   hash and the exact manifest hash in an independently reviewed identity JSON:

   ```json
   {
     "schema": 1,
     "kind": "immutable-apk",
     "source": "/absolute/path/to/verified.apk",
     "sha256": "SOURCE_APK_SHA256",
     "manifestSha256": "EXTRACTED_MANIFEST_SHA256",
     "baseId": "VERIFIED_SYSTEM_BASE_ID",
     "rootfsSha256": "MANIFEST_ROOTFS_SHA256"
   }
   ```

   `immutable-archive` is also supported, with `source` naming the exact seed
   archive. It requires the same separately pinned manifest/base identity. An
   official seed must have exactly the current 14 paths. A legacy immutable seed
   may retain obsolete slots, but those are not forwarded into the output.
   The identity JSON is a trust input, not proof of provenance by itself: verify
   source hashes from an independent release/build record before constructing it.

```sh
python3 runtime/build-official-runtime.py \
  --seed-manifest SEED/assets/runtime/manifest.json \
  --seed-identity SEED/seed-identity.json \
  --official-prefix PREFIX \
  --node-prefix NODE_PREFIX \
  --node-archive DOWNLOADS/node-v24.22.3-linux-arm64.tar.xz \
  --node-shasums DOWNLOADS/SHASUMS256.txt \
  --output BUILD/runtime-rc1 \
  --work BUILD/runtime-work
python3 -m unittest discover -s runtime/tests -v
```

Use separate, empty output/work directories. Downloads, staging and outputs are
external build materials, not Git assets. On this phone they belong under
`/root/.local/share/deepseek-harness/dependencies/{downloads,sources,build}`.

## Verified build contract

The builder checks the pinned manifest, source APK/archive, rootfs size/hash,
baseId, upgrade path contract and every JNI hash. For APK inputs it also binds
manifest/rootfs/JNI to the APK members. JNI has no fallback to an installed tree
or a different checkout. Both original legacy and already-official immutable
seeds are supported. An official seed containing a retired engine tree outside
the current contract is rejected.

The **entire** `opt/node` tree is replaced from the new official archive, including
npm, headers and links. The builder checks all file contents, links and the exact
file set against the SHA256-verified Node archive, then executes that independent
Node to confirm its real version. No stale Node files are carried from the seed.
Ubuntu/Python, installed system bytes, the system `upgrade.baseId` and JNI remain
unchanged. The exact 14 installer paths remain:

```text
opt/dsh
opt/node
etc/dsh-app
etc/profile.d/dsh-app.sh
usr/local/lib/node_modules/pnpm
usr/local/bin/dsh
usr/local/bin/node
usr/local/bin/npm
usr/local/bin/npx
usr/local/bin/corepack
usr/local/bin/pnpm
usr/local/bin/pnpx
usr/local/bin/pn
usr/local/bin/pnx
```

The official npm tree replaces `opt/dsh`; no engine JavaScript is patched.
Foreign-platform binaries, source maps, declaration metadata and emitted-dir
TypeScript sources may be omitted. Runtime JavaScript and other retained package
files remain byte-preserved. The builder loads only pure ELF/pruning helpers;
it does not load retired patch/bridge code or copy any installed user profile.
Official launches already without `--patch` are accepted; the single known legacy
patch invocation is normalized. Leftover patch/import launch flags stop the build.

Output layout:

```text
runtime-rc1/assets/runtime/manifest.json
runtime-rc1/assets/runtime/rootfs-arm64-v8a.tar.xz
runtime-rc1/jniLibs/arm64-v8a/*
runtime-rc1/official-runtime-report.json
```

GNU tar + xz use fixed timestamps, parent-before-child paths and relative links.
The manifest/report record source archive and manifest hashes, seed identity,
Node archive/SHASUMS hashes and origin URL, official lock SHA256, CLI file hashes,
archive size/hash, pruning totals and the official-unmodified capabilities:

```json
{
  "engineDistribution": "official-unmodified",
  "capabilities": {"legacyBridge": false, "enginePatches": false}
}
```

## Verification and remaining acceptance

Unit/integration tests encode independent ELF/path fixtures, exercise original and
already-official seeds, reject hash/path/Node tampering, and build a tiny archive
twice to verify deterministic output, complete Node replacement and system/JNI
preservation. These are build contracts, not complete phone acceptance.

For every real output, compare old/new archive file hashes, modes and link targets
outside the 14 paths; verify every shipped CLI file and lock hash. Test Node SQLite,
PTY, koffi, sharp, native flock, official subprocess execution, ripgrep, npm and
retained pnpm with the new Node in an empty HOME. Run `dsh web --host 127.0.0.1
--port 0 --no-open` in a separate empty HOME, check unauthenticated 401, token
exchange and authenticated HTML/boot/assets, then stop only that smoke process.
Never replace the current 3080 service for a build smoke test.

Normal launch flags remain `dsh web --host 127.0.0.1 --port PORT --no-open`.
The CLI's new internal profile/session architecture is owned by upstream; App
integration must test the actual release modules and fresh/recovery behavior.
Archive/native/empty-HOME smoke results do not establish upgrade behavior against
large existing histories, real Root/PRoot launch, remote QR/computer flows, or all
phone UI interactions. Record those as separate device acceptance work.
