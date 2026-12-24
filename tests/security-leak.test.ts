import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');

function walkFiles(dir: string, acc: string[] = []): string[] {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === 'dist' ||
      entry.name === 'demo-bills' ||
      entry.name === 'shop-related-images' ||
      entry.name === 'local-uploads'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

describe('Zero-Leak Public Repository & Build Bundle Security Tests', () => {
  it('verifies .gitignore strictly blocks secrets, keystores, local DBs, and private shop folders', () => {
    const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    const mustIgnore = [
      '.env',
      '.env.*',
      'shop-related-images/',
      'demo-bills/',
      'project.md',
      '*.keystore',
      '*.jks',
      '*.pem',
      '*.db',
      'local-uploads/',
    ];
    for (const rule of mustIgnore) {
      expect(gitignore, `Missing .gitignore rule: ${rule}`).toContain(rule);
    }
  });

  it('verifies NO private/secret files are tracked or staged in Git', () => {
    const output = execSync('git status --porcelain -uall', { cwd: ROOT, encoding: 'utf8' });
    const lines = output
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const forbiddenPatterns = [
      /\.env\.local$/,
      /\.env\.production$/,
      /\.keystore$/i,
      /\.jks$/i,
      /\.pem$/i,
      /shop-related-images\//,
      /demo-bills\//,
      /manish-signature/i,
      /project\.md$/,
      /local-uploads\//,
      /\.db$/,
    ];

    for (const line of lines) {
      for (const pat of forbiddenPatterns) {
        expect(pat.test(line), `CRITICAL LEAK: Forbidden path visible to Git: ${line}`).toBe(false);
      }
    }
  });

  it('verifies source code contains zero hardcoded real secrets, tokens, or personal shop PII', () => {
    const files = walkFiles(ROOT).filter(
      (f) =>
        /\.(ts|tsx|js|jsx|json|yml|yaml|md|html|css)$/.test(f) &&
        !f.endsWith('security-leak.test.ts') &&
        !f.endsWith('package-lock.json') &&
        !f.endsWith('project.md'),
    );

    const forbiddenSecretPatterns: Array<{ name: string; regex: RegExp }> = [
      { name: 'Private Key Header', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
      { name: 'GitHub PAT', regex: /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
      { name: 'Turso Live DB URL', regex: /libsql:\/\/[a-z0-9-]+-[a-z0-9-]+\.turso\.io/i },
      { name: 'Cloudinary Authenticated URL Secret', regex: /cloudinary:\/\/[0-9]+:[A-Za-z0-9_-]{15,}@/ },
      { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
    ];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const { name, regex } of forbiddenSecretPatterns) {
        expect(regex.test(content), `Secret pattern (${name}) found in ${path.relative(ROOT, file)}`).toBe(false);
      }
    }
  });

  it('verifies built frontend bundle (when present) leaks ZERO server-only secret identifiers', () => {
    const distAssetsDir = path.join(ROOT, 'apps/web/dist/assets');
    if (!fs.existsSync(distAssetsDir)) {
      return; // Checked automatically after `npm run build` in `npm run verify`
    }

    const serverOnlySecretNames = [
      'TURSO_AUTH_TOKEN',
      'SESSION_SECRET',
      'PUBLIC_BILL_SIGNING_SECRET',
      'MEDIA_SIGNING_SECRET',
      'CLOUDINARY_API_SECRET',
      'PUSHER_SECRET',
      'ANDROID_KEYSTORE_BASE64',
    ];

    const jsFiles = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.js'));
    expect(jsFiles.length).toBeGreaterThan(0);

    for (const file of jsFiles) {
      const bundle = fs.readFileSync(path.join(distAssetsDir, file), 'utf8');
      for (const secretName of serverOnlySecretNames) {
        expect(bundle.includes(secretName), `Server secret "${secretName}" leaked into frontend bundle ${file}!`).toBe(
          false,
        );
      }
    }
  });
});
