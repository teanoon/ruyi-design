import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Local acceptance dependency, built from the upstream fixed source revision.
const source = 'github.com/minio/minio@v0.0.0-20251015172955-9e49d5e7a648';
const directory = '/tmp/ruyi-minio-build';
const image = 'ruyi-hosted-objects:minio-9e49d5e7a648';
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env });
  if (result.status !== 0) throw new Error(`${command} failed`);
}
await mkdir(path.join(directory, 'bin'), { recursive: true, mode: 0o700 });
run('go', ['install', source], { ...process.env, GOBIN: path.join(directory, 'bin'), GOPATH: path.join(directory, 'go'), GOCACHE: path.join(directory, 'cache'), CGO_ENABLED: '0', GOOS: 'linux', GOARCH: 'amd64' });
await writeFile(path.join(directory, 'bin/Dockerfile'), `FROM node:24-bookworm-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c\nLABEL org.opencontainers.image.source="https://github.com/minio/minio/tree/9e49d5e7a648"\nCOPY minio /usr/local/bin/minio\nENTRYPOINT ["/usr/local/bin/minio"]\n`);
run('docker', ['build', '--pull=false', '-t', image, path.join(directory, 'bin')]);
console.log(`Built ${image}. Import explicitly with: kind load docker-image --name local ${image}`);
