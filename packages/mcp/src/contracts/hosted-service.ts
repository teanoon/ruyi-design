import { HOSTED_ACCOUNT_PATH, HOSTED_SERVICE_ORIGIN } from './hosted-service-origin.js';
import { ensure } from '../../../shared/src/core/errors.js';

export const isHostedServiceOrigin = (origin: string) => !!HOSTED_SERVICE_ORIGIN && origin === HOSTED_SERVICE_ORIGIN;
export const hostedServiceAvailable = () => !!HOSTED_SERVICE_ORIGIN;
export const hostedAccountPath = () => HOSTED_ACCOUNT_PATH;
export function hostedServiceOrigin() {
  ensure(HOSTED_SERVICE_ORIGIN, 'hosted_not_configured', '官方托管服务尚未配置，请使用本地评审。', 503);
  return HOSTED_SERVICE_ORIGIN;
}
export function assertHostedServiceOrigin(origin: string) {
  ensure(origin === hostedServiceOrigin(), 'untrusted_hosted_origin', '此分享的服务地址不属于当前插件配置的官方托管服务。', 409);
}
