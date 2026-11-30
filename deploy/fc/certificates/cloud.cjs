const { createHash, createHmac, randomUUID } = require("node:crypto");

const encode = value => encodeURIComponent(String(value)).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const digest = value => createHash("sha256").update(value).digest("hex");
const canonical = fields => Object.keys(fields).sort().map(key => `${encode(key)}=${encode(fields[key])}`).join("&");

function credentials(context) {
  const { accessKeyId, accessKeySecret, securityToken } = context?.credentials ?? {};
  if (!accessKeyId || !accessKeySecret || !securityToken) throw new Error("FC certificate role credentials are required");
  return { accessKeyId, accessKeySecret, securityToken };
}

async function result(response, action) {
  const value = await response.json();
  if (!response.ok || (value.Code && value.Code !== 200 && value.Code !== "200")) {
    const code = typeof value.Code === "string" && /^[\w.-]{1,80}$/.test(value.Code) ? value.Code : "CloudRequestFailed";
    throw Object.assign(new Error(`${action} rejected (${code})`), { status: response.status });
  }
  return value;
}

function cloudClient(context) {
  return apiClient(credentials(context));
}

function deploymentCloudClient(accessKeyId, accessKeySecret) {
  if (!accessKeyId || !accessKeySecret) throw new Error("ALIYUN_DEPLOY_ACCESS_KEY_ID and ALIYUN_DEPLOY_ACCESS_KEY_SECRET are required");
  const { getDomain, createDomain } = apiClient({ accessKeyId, accessKeySecret });
  return { getDomain, createDomain };
}

function apiClient({ accessKeyId, accessKeySecret, securityToken }) {
  async function rpc(host, version, action, args) {
    const fields = {
      ...args, Action: action, Version: version, Format: "JSON", AccessKeyId: accessKeyId, SecurityToken: securityToken,
      SignatureMethod: "HMAC-SHA1", SignatureVersion: "1.0", SignatureNonce: randomUUID(), Timestamp: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    };
    fields.Signature = createHmac("sha1", `${accessKeySecret}&`).update(`POST&%2F&${encode(canonical(fields))}`).digest("base64");
    const response = await fetch(`https://${host}/`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000), body: new URLSearchParams(fields) });
    return result(response, action);
  }
  async function fc(method, action, domain, data) {
    const host = "fcv3.cn-hongkong.aliyuncs.com";
    const path = `/2023-03-30/custom-domains${domain ? `/${encode(domain)}` : ""}`;
    const body = data === undefined ? undefined : JSON.stringify(data);
    const hash = digest(body ?? "");
    const headers = { host, "x-acs-action": action, "x-acs-version": "2023-03-30", "x-acs-date": new Date().toISOString().replace(/\.\d+Z$/, "Z"),
      "x-acs-signature-nonce": randomUUID(), "x-acs-content-sha256": hash };
    if (securityToken) headers["x-acs-security-token"] = securityToken;
    if (body) headers["content-type"] = "application/json";
    const keys = Object.keys(headers).sort();
    const signedHeaders = keys.join(";");
    const request = [method, path, "", keys.map(key => `${key}:${headers[key]}\n`).join(""), signedHeaders, hash].join("\n");
    const algorithm = "ACS3-HMAC-SHA256";
    const signature = createHmac("sha256", accessKeySecret).update(`${algorithm}\n${digest(request)}`).digest("hex");
    headers.authorization = `${algorithm} Credential=${accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`;
    return result(await fetch(`https://${host}${path}`, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(15000) }), action);
  }
  return {
    dns: (action, args) => rpc("alidns.aliyuncs.com", "2015-01-09", action, args),
    cas: (action, args) => rpc("cas.aliyuncs.com", "2020-04-07", action, args),
    getDomain: name => fc("GET", "GetCustomDomain", name),
    updateDomain: (name, data) => fc("PUT", "UpdateCustomDomain", name, data),
    createDomain: data => fc("POST", "CreateCustomDomain", undefined, data),
  };
}

module.exports = { cloudClient, deploymentCloudClient };
