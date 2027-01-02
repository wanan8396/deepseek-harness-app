#!/usr/bin/env python3
"""Merge an Actions-built shell with a verified installed runtime; sign locally."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile


def run(*command):
    return subprocess.run([str(v) for v in command], check=True, capture_output=True,
                          text=True).stdout


def digest(archive, name):
    with archive.open(name) as data:
        return hashlib.file_digest(data, 'sha256').hexdigest()


def signature_entry(name):
    return name.upper() == 'META-INF/MANIFEST.MF' or bool(
        re.fullmatch(r'META-INF/[^/]+\.(?:SF|RSA|DSA|EC)', name, re.IGNORECASE))


def certificate(signer, path):
    output = run(signer, 'verify', '--verbose', '--print-certs', path)
    assert 'Verified using v2 scheme (APK Signature Scheme v2): true' in output
    return re.search(r'Signer #1 certificate SHA-256 digest: ([0-9a-f]+)', output).group(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--shell', required=True, type=Path)
    parser.add_argument('--reference', required=True, type=Path)
    parser.add_argument('--build-tools', required=True, type=Path)
    parser.add_argument('--key', required=True, type=Path)
    parser.add_argument('--cert', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    output = args.output.resolve()
    assert not output.exists(), 'Output already exists'
    output.parent.mkdir(parents=True, exist_ok=True)
    signer, aligner, aapt = [args.build_tools / x for x in ('apksigner', 'zipalign', 'aapt2')]
    reference_certificate = certificate(signer, args.reference)
    certificate(signer, args.shell)
    shell_badging = run(aapt, 'dump', 'badging', args.shell)
    reference_badging = run(aapt, 'dump', 'badging', args.reference)
    for value in (shell_badging, reference_badging):
        assert "package: name='app.dsh'" in value
        assert "native-code: 'arm64-v8a'" in value
    shell_code = int(re.search(r"versionCode='(\d+)'", shell_badging).group(1))
    reference_code = int(re.search(r"versionCode='(\d+)'", reference_badging).group(1))
    assert shell_code > reference_code, 'A newer shell versionCode is required'
    assert "name='android.permission.CAMERA'" not in shell_badging

    with zipfile.ZipFile(args.reference) as reference, zipfile.ZipFile(args.shell) as shell:
        assert reference.testzip() is None and shell.testzip() is None
        runtime = json.loads(reference.read('assets/runtime/manifest.json'))
        assert runtime['engineDistribution'] == 'official-unmodified'
        assert runtime['dshVersion'] in shell_badging
        payload = 'assets/runtime/' + runtime['rootfs']
        assert reference.getinfo(payload).file_size == runtime['rootfsBytes']
        assert digest(reference, payload) == runtime['rootfsSha256']
        runtime_names = ['assets/runtime/manifest.json', payload]
        for library, record in runtime['jniLibs'].items():
            assert '/' not in library and library.endswith('.so')
            name = 'lib/arm64-v8a/' + library
            assert reference.getinfo(name).file_size == record['bytes']
            assert digest(reference, name) == record['sha256']
            runtime_names.append(name)
        names = shell.namelist()
        assert 'lib/arm64-v8a/libapp.so' in names
        assert 'lib/arm64-v8a/libdsh_repair.so' in names
        assert 'assets/flutter_assets/kernel_blob.bin' not in names
        assert not any('libbarhopper' in n for n in names)
        for asset in ('dsh_web_modal.js', 'dsh_web_login.js'):
            assert 'assets/flutter_assets/assets/web/' + asset not in names
        guide = json.loads(shell.read('assets/flutter_assets/assets/skills/dsh-app-guide/manifest.json'))
        assert guide['dshVersion'] == runtime['dshVersion']

        with tempfile.TemporaryDirectory(prefix='phone-assemble-', dir=output.parent) as temp:
            work = Path(temp).resolve()
            assert work.parent == output.parent and work.name.startswith('phone-assemble-')
            unsigned, aligned = work / 'unsigned.apk', work / 'aligned.apk'
            def copy_entry(source, dest, name):
                old = source.getinfo(name)
                info = zipfile.ZipInfo(name, date_time=old.date_time)
                info.compress_type = old.compress_type
                info.external_attr, info.create_system = old.external_attr, old.create_system
                info.comment = old.comment
                with source.open(old) as src, dest.open(info, 'w') as dst:
                    shutil.copyfileobj(src, dst, 1024 * 1024)
            with zipfile.ZipFile(unsigned, 'w', allowZip64=True) as merged:
                for name in names:
                    if not signature_entry(name) and name not in runtime_names and not name.startswith('assets/runtime/'):
                        copy_entry(shell, merged, name)
                for name in runtime_names:
                    copy_entry(reference, merged, name)
            run(aligner, '-p', '4', unsigned, aligned)
            run(signer, 'sign', '--key', args.key, '--cert', args.cert,
                '--v1-signing-enabled', 'true', '--v2-signing-enabled', 'true',
                '--v3-signing-enabled', 'true', '--out', output, aligned)
            assert certificate(signer, output) == reference_certificate
            run(aligner, '-c', '-p', '4', output)
            with zipfile.ZipFile(output) as final:
                assert final.testzip() is None
                for name in runtime_names:
                    assert digest(final, name) == digest(reference, name), name
                for name in names:
                    if not signature_entry(name) and name not in runtime_names and not name.startswith('assets/runtime/'):
                        assert digest(final, name) == digest(shell, name), name

    result = dict(package='app.dsh', version=runtime['dshVersion'], versionCode=shell_code,
                  bytes=output.stat().st_size, sha256=hashlib.sha256(output.read_bytes()).hexdigest(),
                  signingCertificateSha256=reference_certificate, runtimeVersion=runtime['runtimeVersion'],
                  rootfsSha256=runtime['rootfsSha256'], runtimeUnchanged=True, shellContentUnchanged=True)
    output.with_suffix('.verification.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
