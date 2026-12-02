type HomePage = "site-home" | "site-pricing" | "site-guide" | "account-login" | "account-register" | "console-projects";

export type WebsiteChrome = {
  link(label: string, page: string, scene?: string, classes?: string): string;
  brand(): string;
  header(): string;
  footer(): string;
};

export function websiteChrome(routes?: Readonly<Record<string, string>>, brandImage?: string): WebsiteChrome;

export function renderHomepage(options?: {
  routes?: Record<HomePage, string>;
  brandImage?: string;
  screenshots?: { tokens: string; states: string };
  previewHref?: string;
}): string;

export function setHomepageMemberState(root: HTMLElement, signedIn: boolean, routes?: Readonly<Record<string, string>>): void;

export function assignReviewIds(root: HTMLElement): void;
