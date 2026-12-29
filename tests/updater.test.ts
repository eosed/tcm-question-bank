import { describe, it, expect } from 'vitest';
import {
  compareSemver,
  parseCustomManifest,
  parseGitHubRelease,
  pickPlatformAsset,
} from '../electron/updater.js';

describe('Dual-source updater (GitHub Releases + Custom JSON manifest)', () => {
  it('compares semantic versions accurately', () => {
    expect(compareSemver('1.0.1', '1.0.0')).toBeGreaterThan(0);
    expect(compareSemver('v1.2.0', '1.1.9')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('1.0.0-beta.1', '1.0.0')).toBeLessThan(0);
    expect(compareSemver('0.9.9', '1.0.0')).toBeLessThan(0);
  });

  it('picks the right platform asset from GitHub Releases and computes hasUpdate', () => {
    const assets = [
      {
        name: '学院题库与组卷系统-安装程序-1.0.1.exe',
        browser_download_url: 'https://example.com/setup-1.0.1.exe',
        size: 95_000_000,
      },
      {
        name: '学院题库与组卷系统-绿色便携版-1.0.1.exe',
        browser_download_url: 'https://example.com/portable-1.0.1.exe',
        size: 94_000_000,
      },
      {
        name: '学院题库与组卷系统-Mac苹果芯片M系列便携版-1.0.1.zip',
        browser_download_url: 'https://example.com/mac-arm64-1.0.1.zip',
        size: 125_000_000,
      },
      {
        name: '学院题库与组卷系统-MacIntel芯片便携版-1.0.1.zip',
        browser_download_url: 'https://example.com/mac-x64-1.0.1.zip',
        size: 130_000_000,
      },
    ];

    expect(pickPlatformAsset(assets, 'win-installer')?.name).toContain('安装程序');
    expect(pickPlatformAsset(assets, 'win-portable')?.name).toContain('绿色便携版');
    expect(pickPlatformAsset(assets, 'mac-arm64')?.name).toContain('Mac苹果芯片');
    expect(pickPlatformAsset(assets, 'mac-x64')?.name).toContain('MacIntel');

    const res = parseGitHubRelease(
      {
        tag_name: 'v1.0.1',
        name: 'v1.0.1 Bugfix Release',
        body: '- 修复列表与组卷预览问题',
        published_at: '2026-12-30T10:00:00Z',
        html_url: 'https://github.com/eosed/tcm-question-bank/releases/tag/v1.0.1',
        assets,
      },
      '1.0.0',
      'win-installer'
    );
    expect(res.hasUpdate).toBe(true);
    expect(res.latestVersion).toBe('1.0.1');
    expect(res.downloadUrl).toBe('https://example.com/setup-1.0.1.exe');

    const same = parseGitHubRelease({ tag_name: 'v1.0.0', assets }, '1.0.0', 'win-installer');
    expect(same.hasUpdate).toBe(false);
  });

  it('parses custom JSON update manifest and resolves relative download URLs', () => {
    const res = parseCustomManifest(
      {
        version: '1.0.2',
        releaseNotes: '内网更新测试版',
        downloads: {
          'win-portable': './packages/portable-1.0.2.exe',
        },
      },
      '1.0.0',
      'win-portable',
      'http://192.168.1.50:8080/updates/manifest.json'
    );

    expect(res.source).toBe('custom');
    expect(res.hasUpdate).toBe(true);
    expect(res.downloadUrl).toBe('http://192.168.1.50:8080/updates/packages/portable-1.0.2.exe');
    expect(res.assetName).toBe('portable-1.0.2.exe');
  });
});
