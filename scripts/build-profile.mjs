import { spawnSync } from 'node:child_process';
const profile = process.argv[2];
if (!['release', 'local'].includes(profile) || !process.env.npm_execpath) throw new Error('Run through npm with a known build profile');
const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], { stdio: ['inherit', 2, 2], env: { ...process.env, RUYI_BUILD_PROFILE: profile } });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
