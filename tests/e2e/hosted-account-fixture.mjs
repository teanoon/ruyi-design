import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { HostedKeyStore } from '../../packages/mcp/dist/packages/mcp/src/hosted/account-key.js';

const inboxProbe = `
import { readdir, readFile } from 'node:fs/promises';
const [address, purpose] = process.argv.slice(1);
for (const file of await readdir('/mail/inbox')) {
  if (!file.endsWith('.json')) continue;
  try {
    const item = JSON.parse(await readFile('/mail/inbox/' + file, 'utf8'));
    if (item.recipient === address && item.purpose === purpose) console.log(JSON.stringify(item.url));
  } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
}
`;

export function accountFixture({ base, kubectl, until, remember }) {
  async function api(route, { method = 'GET', body, auth } = {}) {
    const response = await fetch(new URL(route, base), {
      method, redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { Origin: base, ...(auth && { Cookie: auth.cookie, 'X-Ruyi-CSRF': auth.csrf }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { response, data: await response.json().catch(() => undefined) };
  }

  async function mailToken(address, purpose) {
    let value;
    await until(() => {
      const raw = kubectl(['exec', 'deploy/ruyi-membership-api', '--', 'node', '--input-type=module', '-e', inboxProbe, address, purpose]);
      const urls = raw.trim().split('\n').filter(Boolean).map(line => new URL(JSON.parse(line)));
      assert(urls.every(url => url.origin === base && !url.search));
      value = urls.at(-1);
      return Boolean(value);
    }, '等待隔离账号收件箱中的验证消息', 12000);
    const token = remember(new URLSearchParams(value.hash.slice(1)).get('token'));
    assert(token);
    return token;
  }

  async function login(email, password) {
    const { response, data } = await api('/membership/api/account/login', { method: 'POST', body: { email, password } });
    assert.equal(response.status, 200, '隔离测试账号必须可登录');
    const cookie = remember(response.headers.getSetCookie()[0].split(';')[0]);
    const value = remember(cookie.slice(cookie.indexOf('=') + 1));
    return { cookie, value, csrf: remember(data.csrf) };
  }

  return {
    api, login,
    async register(name, label) {
      const email = `ruyi-e2e-${label}-${randomBytes(7).toString('hex')}@example.test`;
      const password = remember(randomBytes(24).toString('base64url'));
      const registered = await api('/membership/api/account/register', { method: 'POST', body: { name, email, password } });
      assert.equal(registered.response.status, 202, '隔离测试账号必须可注册');
      const token = await mailToken(email, 'verify');
      const verified = await api('/membership/api/account/verify', { method: 'POST', body: { token } });
      assert.equal(verified.response.status, 204, '测试收件箱链接必须可验证');
      return { email, password, auth: await login(email, password) };
    },
    async reset(account) {
      const reset = await api('/membership/api/account/password-reset-email', { method: 'POST', body: { email: account.email } });
      assert.equal(reset.response.status, 202);
      const password = remember(randomBytes(24).toString('base64url'));
      const token = await mailToken(account.email, 'reset');
      assert.equal((await api('/membership/api/account/reset', { method: 'POST', body: { token, password } })).response.status, 204);
      assert.equal((await api('/membership/api/account/session', { auth: account.auth })).response.status, 401);
      return { ...account, password, auth: await login(account.email, password) };
    },
    async key(auth, directory) {
      const path = '/membership/api/account/keys';
      const { response, data } = await api(path, { method: 'POST', auth, body: { name: '隔离 E2E 插件' } });
      assert.equal(response.status, 201);
      const key = remember(data.key);
      assert.equal(typeof key, 'string');
      const listed = await api(path, { auth });
      assert.equal(listed.response.status, 200);
      assert(!JSON.stringify(listed.data).includes(key));
      if (directory) await new HostedKeyStore(directory).configure(key);
      return { id: data.id, key };
    },
    async browserSession(context, auth) {
      await context.addCookies([{ name: auth.cookie.slice(0, auth.cookie.indexOf('=')), value: auth.value,
        domain: new URL(base).hostname, path: '/membership/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
    },
  };
}
