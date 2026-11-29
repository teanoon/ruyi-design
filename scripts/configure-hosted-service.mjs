import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const config = JSON.parse(await readFile(path.join(root, 'config/hosted-service.json'), 'utf8'));
const profile = process.env.RUYI_BUILD_PROFILE ?? 'release';
if (!['release', 'local'].includes(profile)) throw new Error('Unknown RUYI_BUILD_PROFILE');
const origin = profile === 'local' ? config.localOrigin : config.officialOrigin;
const accountPath = profile === 'local' ? config.localAccountPath ?? '' : config.officialAccountPath ?? '';
if (typeof accountPath !== 'string' || accountPath && (!origin || !/^(\/[a-z0-9][a-z0-9-]*)+$/.test(accountPath)))
  throw new Error('Hosted account path must be a canonical path on the configured HTTPS origin');
if (origin !== null) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password)
    throw new Error('Hosted service must be a canonical HTTPS origin maintained in config/hosted-service.json');
}
await writeFile(path.join(root, 'dist/contracts/hosted-service-origin.js'),
  `// Maintainer build configuration (${profile}).\nexport const HOSTED_SERVICE_ORIGIN = ${origin === null ? 'undefined' : JSON.stringify(origin)};\nexport const HOSTED_ACCOUNT_PATH = ${JSON.stringify(accountPath)};\n`);
console.log(`Hosted service profile: ${profile}${origin === null ? ' (not configured)' : ''}`);
