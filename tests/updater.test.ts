import { describe, it, expect } from 'vitest';
import {
  checkForUpdates,
  compareSemver,
  DEFAULT_UPDATER_CONFIG,
  detectPlatformTarget,
  parseCustomManifest,
  parseGitHubRelease,
  pickPlatformAsset,
} from '../electron/updater.js';

describe('Dual-source updater (GitHub Releases + Custom JSON manifest)', () => {
  it('compares semantic versions accurately', () => {
    expect(compareSemver('1.3.1', '1.3.0')).toBeGreaterThan(0);
    expect(compareSemver('v1.3.0', '1.2.0')).toBeGreaterThan(0);
    expect(compareSemver('1.3.0', '1.3.0')).toBe(0);
    expect(compareSemver('1.3.0-beta.1', '1.3.0')).toBeLessThan(0);
    expect(compareSemver('0.9.9', '1.3.0')).toBeLessThan(0);
  });

  it('picks Windows portable/installer and Apple Silicon Mac assets, and drops Intel Mac', async () => {
    const assets = [
      {
        name: '学院题库与组卷系统-绿色便携版-1.3.0.exe',
        browser_download_url: 'https://example.com/portable-1.3.0.exe',
        size: 94_000_000,
      },
      {
        name: '学院题库与组卷系统-Mac苹果芯片M系列便携版-1.3.0.zip',
        browser_download_url: 'https://example.com/mac-arm64-1.3.0.zip',
        size: 125_000_000,
      },
    ];

    expect(pickPlatformAsset(assets, 'win-portable')?.name).toContain('绿色便携版');
    expect(pickPlatformAsset(assets, 'win-installer')?.name).toContain('绿色便携版');
    expect(pickPlatformAsset(assets, 'mac-arm64')?.name).toContain('Mac苹果芯片');
    expect(pickPlatformAsset(assets, 'mac-x64-unsupported')).toBeNull();
    expect(detectPlatformTarget('darwin', 'x64', false)).toBe('mac-x64-unsupported');
    expect(detectPlatformTarget('darwin', 'arm64', false)).toBe('mac-arm64');

    const intelCheck = await checkForUpdates(
      DEFAULT_UPDATER_CONFIG,
      '1.2.0',
      'mac-x64-unsupported'
    );
    expect(intelCheck.hasUpdate).toBe(false);
    expect(intelCheck.error).toContain('Intel');

    const res = parseGitHubRelease(
      {
        tag_name: 'v1.3.0',
        name: 'v1.3.0 Release',
        body: '- 新增教材页码备注与上传查重',
        published_at: '2026-12-31T10:00:00Z',
        html_url: 'https://github.com/eosed/tcm-question-bank/releases/tag/v1.3.0',
        assets,
      },
      '1.2.0',
      'win-portable'
    );
    expect(res.hasUpdate).toBe(true);
    expect(res.latestVersion).toBe('1.3.0');
    expect(res.downloadUrl).toBe('https://example.com/portable-1.3.0.exe');

    const same = parseGitHubRelease({ tag_name: 'v1.3.0', assets }, '1.3.0', 'win-portable');
    expect(same.hasUpdate).toBe(false);
  });

  it('parses custom JSON update manifest and resolves relative download URLs', () => {
    const res = parseCustomManifest(
      {
        version: '1.3.1',
        releaseNotes: '内网更新测试版',
        downloads: {
          'win-portable': './packages/portable-1.3.1.exe',
        },
      },
      '1.3.0',
      'win-portable',
      'http://192.168.1.50:8080/updates/manifest.json'
    );

    expect(res.source).toBe('custom');
    expect(res.hasUpdate).toBe(true);
    expect(res.downloadUrl).toBe('http://192.168.1.50:8080/updates/packages/portable-1.3.1.exe');
    expect(res.assetName).toBe('portable-1.3.1.exe');
  });
});
