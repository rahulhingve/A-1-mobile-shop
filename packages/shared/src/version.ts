export type UpdateChannel = 'stable' | 'development';

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prereleaseTag: string | null;
  prereleaseNum: number | null;
}

export interface ReleaseAssetInfo {
  name: string;
  url: string;
  sizeBytes: number;
}

export interface AppReleaseInfo {
  tagName: string;
  version: string;
  isPrerelease: boolean;
  publishedAt: string;
  notes: string;
  htmlUrl: string;
  windows: ReleaseAssetInfo | null;
  android: ReleaseAssetInfo | null;
}

export interface GitHubReleaseRaw {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  body?: string;
  html_url?: string;
  assets?: Array<{
    name?: string;
    browser_download_url?: string;
    size?: number;
  }>;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

export function isPrereleaseVersion(raw: string): boolean {
  return /-(rc|alpha|beta)\./i.test(normalizeVersion(raw));
}

export function parseSemver(raw: string): ParsedSemver | null {
  const clean = normalizeVersion(raw);
  const m = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([a-zA-Z]+)\.?(\d+)?)?$/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prereleaseTag: m[4] ? m[4].toLowerCase() : null,
    prereleaseNum: m[5] !== undefined ? Number(m[5]) : null,
  };
}

/**
 * SemVer 2.0 comparator:
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 * Note: Stable (0.1.0) > Prerelease (0.1.0-rc.99) > (0.1.0-rc.7).
 */
export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) {
    return normalizeVersion(aRaw).localeCompare(normalizeVersion(bRaw));
  }
  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;

  // Same core version: stable beats prerelease
  if (!a.prereleaseTag && !b.prereleaseTag) return 0;
  if (!a.prereleaseTag && b.prereleaseTag) return 1;
  if (a.prereleaseTag && !b.prereleaseTag) return -1;

  const rank = (tag: string) => (tag === 'rc' ? 3 : tag === 'beta' ? 2 : tag === 'alpha' ? 1 : 0);
  const ra = rank(a.prereleaseTag!);
  const rb = rank(b.prereleaseTag!);
  if (ra !== rb) return ra > rb ? 1 : -1;

  const na = a.prereleaseNum ?? 0;
  const nb = b.prereleaseNum ?? 0;
  if (na !== nb) return na > nb ? 1 : -1;
  return 0;
}

export function isNewerVersion(latestRaw: string, currentRaw: string): boolean {
  return compareSemver(latestRaw, currentRaw) > 0;
}

export function selectLatestReleaseForChannel(
  rawReleases: GitHubReleaseRaw[],
  channel: UpdateChannel,
): AppReleaseInfo | null {
  const candidates: AppReleaseInfo[] = [];

  for (const rel of rawReleases) {
    if (!rel || rel.draft || !rel.tag_name) continue;
    const version = normalizeVersion(rel.tag_name);
    if (!parseSemver(version)) continue;

    const isPre = Boolean(rel.prerelease) || isPrereleaseVersion(version);
    if (channel === 'stable' && isPre) continue;

    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const winAsset = assets.find((a) => a.name?.toLowerCase().endsWith('.exe') && a.browser_download_url);
    const apkAsset = assets.find((a) => a.name?.toLowerCase().endsWith('.apk') && a.browser_download_url);

    // Only advertise releases that have at least one downloadable installer asset attached
    if (!winAsset && !apkAsset) continue;

    candidates.push({
      tagName: rel.tag_name,
      version,
      isPrerelease: isPre,
      publishedAt: rel.published_at ?? '',
      notes: (rel.body ?? '').slice(0, 600),
      htmlUrl: rel.html_url ?? '',
      windows: winAsset
        ? { name: winAsset.name!, url: winAsset.browser_download_url!, sizeBytes: Number(winAsset.size ?? 0) }
        : null,
      android: apkAsset
        ? { name: apkAsset.name!, url: apkAsset.browser_download_url!, sizeBytes: Number(apkAsset.size ?? 0) }
        : null,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => compareSemver(b.version, a.version));
  return candidates[0] ?? null;
}
