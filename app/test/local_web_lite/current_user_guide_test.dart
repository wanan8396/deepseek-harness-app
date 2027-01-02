import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('current guide ships matching bilingual official runtime pages, not legacy feature instructions', () {
    const base = 'assets/skills/dsh-app-guide/';
    final manifest = jsonDecode(File('${base}manifest.json').readAsStringSync()) as Map;
    expect(manifest['dshVersion'], '0.4.1-alpha.1');
    expect(manifest['name'], 'deepseek-harness-guide');
    final skill = File('${base}SKILL.md').readAsStringSync();
    expect(skill, contains('name: deepseek-harness-guide'));
    expect(skill, contains('# deepseek-harness:managed'));
    expect(skill, isNot(matches(RegExp(r'ds[h]?-go|DSH Go', caseSensitive: false))));
    final files = (manifest['files'] as Map).cast<String, String>();
    for (final language in ['zh', 'en']) {
      final pages = files.entries.where((entry) => entry.value.startsWith('$language/')).toList();
      expect(pages, hasLength(12));
      final contents = pages.map((entry) => File('$base${entry.key}').readAsStringSync()).join('\n');
      expect(contents, contains('DeepSeek harness'));
      expect(contents, isNot(matches(RegExp(r'ds[h]?-go|DSH Go', caseSensitive: false))));
      expect(contents, contains('PRoot'));
      expect(contents, contains('Root'));
    }
  });

  test('local dependency guide fixes the private layout and four guest-only examples', () {
    const base = 'assets/skills/dsh-app-guide/';
    const layout = [
      '/root/.local/share/deepseek-harness/dependencies',
      'DSH_DEPENDENCY_ROOT',
      '`bin/`',
      '`npm/`',
      '`npm/bin`',
      '`python/`',
      '`venvs/`',
      '`downloads/`',
      '`sources/`',
      '`build/`',
      '`tmp/`',
      '`cache/`',
      '`cargo/`',
      '`rustup/`',
      '`go/`',
      'NPM_CONFIG_PREFIX',
      'PYTHONUSERBASE',
      'NPM_CONFIG_CACHE',
      'NPM_CONFIG_DEVDIR',
      'PIP_CACHE_DIR',
      'CARGO_HOME',
      'RUSTUP_HOME',
      'GOPATH',
      'GOMODCACHE',
      'GOCACHE',
      'CCACHE_DIR',
      'TMPDIR',
      '`/usr`',
      '`dpkg/apt`',
      '`node_modules`',
      '`/opt/dsh`',
      '`Download/DeepSeek-harness`',
      'noexec',
      'PATH',
    ];
    const examples = [
      r'python3 -m venv "$DSH_DEPENDENCY_ROOT/venvs/my-tool"',
      r'PYTHONUSERBASE="$DSH_DEPENDENCY_ROOT/python" python3 -m pip install --user PACKAGE',
      r'NPM_CONFIG_PREFIX="$DSH_DEPENDENCY_ROOT/npm" npm install -g TOOL_PACKAGE',
      r'curl -L -o "$DSH_DEPENDENCY_ROOT/downloads/my-tool.tar.gz" "$SOURCE_URL"',
      r'cmake -S "$DSH_DEPENDENCY_ROOT/sources/my-tool" -B "$DSH_DEPENDENCY_ROOT/build/my-tool"',
    ];
    const boundaries = {
      'zh': [
        '正常与恢复 profile、Root 与 PRoot 共用同一持久私有目录',
        '追加到 `PATH` 末尾',
        '旧位置已安装的工具不会自动搬迁',
        '不新增按钮',
        '当前 14 项引擎升级路径之外',
        '卸载、清除 App 数据或明确重置会影响这里的私有依赖',
      ],
      'en': [
        'Normal and recovery profiles, Root and PRoot share the same persistent private directory',
        'appended to the end of `PATH`',
        'Previously installed tools are not moved automatically',
        'adds no buttons',
        'outside the current 14 engine-upgrade paths',
        'Uninstalling, clearing app data or explicitly resetting affects these private dependencies',
      ],
    };
    for (final language in ['zh', 'en']) {
      final contents = File('$base$language-03-engine-hosts.md').readAsStringSync();
      for (final required in [...layout, ...examples, ...boundaries[language]!]) {
        expect(contents, contains(required), reason: '$language: $required');
      }
      expect(RegExp(r'```bash\n[\s\S]*?```').allMatches(contents), hasLength(4));
      expect(contents, isNot(matches(RegExp(r'\bPIP_(?:TARGET|PREFIX|USER)\s*='))));
      expect(contents, isNot(contains(r'D:\Tools')));
    }
  });

  test('local-only guide describes first-run permissions, top sidebar button and no computer connection', () {
    const base = 'assets/skills/dsh-app-guide/';
    const zh = {
      'README.md': ['只运行手机本机', '不提供电脑连接、扫码或连接管理入口', '系统权限', '顶部按钮与侧栏'],
      'SKILL.md': ['只运行手机本机', '首次系统权限', '顶部按钮与侧栏'],
      'zh-04-permissions.md': ['首次新装', '由 Android 系统状态确认', 'App 中明确确认', '不会自动记为系统授予', '不再自动重复', 'Android 系统设置'],
      'zh-05-web.md': ['只看本机网页', '没有本机/电脑入口', '没有连接管理', '扫码', '局域网', '最近连接'],
      'zh-06-navigation.md': ['打开侧边栏按钮', '侧栏内同款按钮', '没有底部常驻入口', '手势与返回'],
      'zh-10-settings.md': ['Android 系统设置', '首次新装', '不再自动重复办理'],
    };
    const en = {
      'README.md': [
        'Everything runs on this phone',
        'no computer connection, QR scanning or connection management entry',
        'System permissions',
        'Top button and sidebar',
      ],
      'SKILL.md': ['local runtime', 'first-run permissions', 'sidebar'],
      'en-04-permissions.md': [
        'First installation',
        'confirmed by Android',
        'explicit confirmation in the app',
        'never recorded as a system grant',
        'does not repeat automatically',
        'Android system settings',
      ],
      'en-05-web.md': [
        'Local webpage only',
        'no computer connection entry',
        'no connection management',
        'no QR scanning',
        'no LAN discovery',
        'no recent-connections',
      ],
      'en-06-navigation.md': [
        'Open sidebar button',
        'matching button inside it',
        'no bottom whale',
        'Gestures and going back',
      ],
      'en-10-settings.md': ['Android system settings', 'first installation', 'does not repeat automatically'],
    };
    for (final entry in {...zh, ...en}.entries) {
      final contents = File('$base${entry.key}').readAsStringSync();
      for (final required in entry.value) {
        expect(contents, contains(required), reason: '${entry.key}: $required');
      }
    }
    final index = File('${base}README.md').readAsStringSync();
    expect(index, contains('DeepSeek harness 0.4.1-alpha.1'));
    for (final language in ['zh', 'en']) {
      for (var number = 1; number <= 12; number++) {
        expect(index, contains('$language/${number.toString().padLeft(2, '0')}-'));
      }
    }
    for (final language in ['zh', 'en']) {
      final contents = [
        '${base}SKILL.md',
        '${base}README.md',
        for (var number = 1; number <= 12; number++) '$base$language-${number.toString().padLeft(2, '0')}-',
      ];
      for (final path in contents) {
        if (path.endsWith('-')) continue;
        final page = path.split('/').last;
        final text = File(path).readAsStringSync();
        expect(text, isNot(contains('底部鲸鱼')), reason: path);
        expect(text, isNot(contains('扫码相机')), reason: path);
        expect(text, isNot(contains('This phone/Connect computer')), reason: path);
        expect(text, isNot(contains('连接电脑')), reason: path);
        if (page != 'README.md' && page != 'en-05-web.md') {
          expect(text, isNot(contains('QR scanning')), reason: path);
        }
        if (page != 'en-06-navigation.md') {
          expect(text, isNot(contains('bottom whale')), reason: path);
        }
      }
    }
  });
}
