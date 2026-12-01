import type { WebsiteChrome } from "./views-home.js";

export function guide(model: { scene: string }, chrome?: WebsiteChrome): string;
export function renderAuth(content: string, chrome?: WebsiteChrome): string;

export function auth(model: {
  page: "account-login" | "account-register" | "account-recovery" | "account-verify";
  scene: string;
  email?: string;
  name?: string;
  retryText?: string;
}, chrome?: WebsiteChrome): string;
