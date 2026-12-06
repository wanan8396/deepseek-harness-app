"""Pinned immutable seed and full Node-tree provenance fail closed."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

SPEC = importlib.util.spec_from_file_location('official_builder', Path(__file__).parents[1] / 'build-official-runtime.py')
builder = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(builder)
digest = lambda data: hashlib.sha256(data).hexdigest()


class SeedIdentityTest(unittest.TestCase):
    def fixture(self, root, *, official=True, apk=True):
        folder = root / 'assets/runtime'
        folder.mkdir(parents=True)
        archive = folder / 'rootfs.tar.xz'
        archive.write_bytes(b'immutable rootfs archive fixture')
        seed = {'abi': 'arm64-v8a', 'rootfs': archive.name, 'rootfsBytes': archive.stat().st_size,
                'rootfsSha256': digest(archive.read_bytes()),
                'upgrade': {'schema': 1, 'baseId': 'a' * 64, 'paths': list(builder.ENGINE_PATHS)},
                'jniLibs': {'libproot.so': {'bytes': 3, 'sha256': digest(b'jni')}}}
        if official:
            seed['engineDistribution'] = 'official-unmodified'
        else:
            seed['upgrade']['paths'].append('opt/retired')
        manifest = folder / 'manifest.json'
        manifest.write_text(json.dumps(seed))
        source = root / 'immutable.apk' if apk else archive
        if apk:
            with zipfile.ZipFile(source, 'w') as z:
                z.writestr('assets/runtime/manifest.json', manifest.read_bytes())
                z.writestr('assets/runtime/' + archive.name, archive.read_bytes())
                z.writestr('lib/arm64-v8a/libproot.so', b'jni')
                z.writestr('assets/runtime/licenses/proot-COPYING.txt', b'license fixture')
        identity = {'schema': 1, 'kind': 'immutable-apk' if apk else 'immutable-archive',
                    'source': str(source), 'sha256': digest(source.read_bytes()),
                    'manifestSha256': digest(manifest.read_bytes()), 'baseId': 'a' * 64,
                    'rootfsSha256': seed['rootfsSha256']}
        identity_file = root / 'identity.json'
        identity_file.write_text(json.dumps(identity))
        return manifest, identity_file, seed, identity

    def test_official_apk_and_legacy_immutable_archive_are_supported(self):
        for official, apk in ((True, True), (False, False)):
            with self.subTest(official=official), tempfile.TemporaryDirectory() as temp:
                m, i, seed, identity = self.fixture(Path(temp), official=official, apk=apk)
                self.assertEqual((seed, identity), builder.verified_seed(m, i))
                hashes = builder.copy_seed_licenses(identity, Path(temp) / 'output')
                self.assertEqual({'assets/runtime/licenses/proot-COPYING.txt': digest(b'license fixture')} if apk else {}, hashes)

    def test_identity_hash_base_and_source_mismatches_stop(self):
        for key in ('manifestSha256', 'baseId', 'rootfsSha256', 'sha256'):
            with self.subTest(key=key), tempfile.TemporaryDirectory() as temp:
                m, i, seed, identity = self.fixture(Path(temp))
                identity[key] = 'b' * 64
                i.write_text(json.dumps(identity))
                with self.assertRaises(ValueError):
                    builder.verified_seed(m, i)

    def test_official_seed_unknown_mutation_path_stops_even_with_new_manifest_hash(self):
        with tempfile.TemporaryDirectory() as temp:
            m, i, seed, identity = self.fixture(Path(temp))
            seed['upgrade']['paths'].append('root')
            m.write_text(json.dumps(seed))
            identity['manifestSha256'] = digest(m.read_bytes())
            i.write_text(json.dumps(identity))
            with self.assertRaisesRegex(ValueError, '14 engine paths'):
                builder.verified_seed(m, i)

    def test_seed_archive_tampering_stops(self):
        with tempfile.TemporaryDirectory() as temp:
            m, i, seed, _ = self.fixture(Path(temp))
            (m.parent / seed['rootfs']).write_bytes(b'changed archive')
            with self.assertRaisesRegex(ValueError, 'checksum/size'):
                builder.verified_seed(m, i)


class NodeIdentityTest(unittest.TestCase):
    def test_node_archive_file_set_links_and_content_are_verified(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            prefix = root / 'node-v24.22.3-linux-arm64'
            (prefix / 'bin').mkdir(parents=True)
            (prefix / 'bin/node').write_bytes(b'node fixture')
            (prefix / 'bin/npm').symlink_to('node')
            archive = root / (prefix.name + '.tar.xz')
            with tarfile.open(archive, 'w:xz') as tar:
                tar.add(prefix, arcname=prefix.name)
            shasums = root / 'SHASUMS256.txt'
            shasums.write_text(digest(archive.read_bytes()) + '  ' + archive.name + '\n')
            with patch.object(builder.subprocess, 'check_output', return_value='v24.22.3\n'):
                self.assertEqual('24.22.3', builder.verified_node(prefix, archive, shasums)['version'])
                (prefix / 'extra').write_text('untracked')
                with self.assertRaisesRegex(ValueError, 'extra or missing'):
                    builder.verified_node(prefix, archive, shasums)
                (prefix / 'extra').unlink()
                (prefix / 'bin/node').chmod(0o000)
                with self.assertRaisesRegex(ValueError, 'Node mode'):
                    builder.verified_node(prefix, archive, shasums)
                (prefix / 'bin/node').chmod(0o644)
                (prefix / 'bin/node').write_bytes(b'tamper bytes')
                with self.assertRaisesRegex(ValueError, 'Node file'):
                    builder.verified_node(prefix, archive, shasums)


if __name__ == '__main__':
    unittest.main()
