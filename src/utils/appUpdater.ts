// Built-in GitHub Releases Auto-Update Checker for philosophique (Android APK + Windows EXE)
import { Capacitor, registerPlugin } from '@capacitor/core';

export const APP_VERSION = '1.0.35';

export interface AppUpdateProgress {
  stage: 'downloading' | 'installing' | 'permission';
  pct: number;
  received: number;
  total: number;
}

interface ApkUpdaterPluginApi {
  downloadAndInstall(opts: { url: string; version: string }): Promise<{
    status: 'installing' | 'needs_permission';
    message?: string;
  }>;
  installCachedApk(): Promise<{
    status: 'installing' | 'needs_permission';
    message?: string;
  }>;
  addListener(
    eventName: 'progress',
    cb: (data: AppUpdateProgress) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const ApkUpdaterNative = registerPlugin<ApkUpdaterPluginApi>('ApkUpdater');

export function isAndroidSelfUpdateAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function startAndroidApkUpdate(
  url: string,
  version: string,
  onProgress: (p: AppUpdateProgress) => void
): Promise<{ status: 'installing' | 'needs_permission'; message?: string }> {
  const handle = await ApkUpdaterNative.addListener('progress', onProgress);
  try {
    return await ApkUpdaterNative.downloadAndInstall({ url, version });
  } finally {
    await handle.remove().catch(() => {});
  }
}

export async function installCachedAndroidApk(
  onProgress: (p: AppUpdateProgress) => void
): Promise<{ status: 'installing' | 'needs_permission'; message?: string }> {
  const handle = await ApkUpdaterNative.addListener('progress', onProgress);
  try {
    return await ApkUpdaterNative.installCachedApk();
  } finally {
    await handle.remove().catch(() => {});
  }
}
export const GITHUB_OWNER = 'huijinshaerqian-cmyk';
export const GITHUB_REPO = 'philosophique';
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
export const GITHUB_LATEST_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

export interface ReleaseAssetInfo {
  name: string;
  size: number;
  downloadUrl: string;
  mirrorUrl: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  notes: string;
  publishedAt: string;
  htmlUrl: string;
  apkAsset: ReleaseAssetInfo | null;
  winAsset: ReleaseAssetInfo | null;
}

export function normalizeSemver(raw: string): [number, number, number] {
  const clean = (raw || '').trim().replace(/^v/i, '');
  const parts = clean.split('.').map((p) => parseInt(p.replace(/[^\d].*$/, ''), 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const [a1, a2, a3] = normalizeSemver(latest);
  const [b1, b2, b3] = normalizeSemver(current);
  if (a1 !== b1) return a1 > b1;
  if (a2 !== b2) return a2 > b2;
  return a3 > b3;
}

export function toChinaMirrorUrl(githubUrl: string): string {
  if (!githubUrl) return '';
  return `https://ghfast.top/${githubUrl}`;
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const res = await fetch(GITHUB_LATEST_API, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? '尚未检测到已发布的 Release 版本'
        : `检查更新失败 (HTTP ${res.status})`
    );
  }
  const data = (await res.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    published_at?: string;
    html_url?: string;
    assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
  };

  const latestVersion = (data.tag_name || APP_VERSION).replace(/^v/i, '');
  const assets = Array.isArray(data.assets) ? data.assets : [];

  const toAsset = (
    a?: { name?: string; size?: number; browser_download_url?: string }
  ): ReleaseAssetInfo | null => {
    if (!a?.browser_download_url) return null;
    return {
      name: a.name || 'download',
      size: a.size || 0,
      downloadUrl: a.browser_download_url,
      mirrorUrl: toChinaMirrorUrl(a.browser_download_url),
    };
  };

  const apkAsset = toAsset(assets.find((a) => /\.apk$/i.test(a.name || '')));
  const winAsset = toAsset(
    assets.find((a) => /setup.*\.exe$/i.test(a.name || '')) ||
      assets.find((a) => /\.(exe|msi|zip)$/i.test(a.name || ''))
  );

  return {
    currentVersion: APP_VERSION,
    latestVersion,
    hasUpdate: isNewerVersion(latestVersion, APP_VERSION),
    releaseName: data.name || `v${latestVersion}`,
    notes: (data.body || '').trim(),
    publishedAt: data.published_at || '',
    htmlUrl: data.html_url || GITHUB_RELEASES_PAGE,
    apkAsset,
    winAsset,
  };
}
