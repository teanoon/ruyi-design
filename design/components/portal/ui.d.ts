export function icon(name: string): string;
export function pill(label: string, tone?: string): string;
export function alert(title: string, description: string, tone?: string): string;
export function heading(eyebrow: string, title: string, description: string, actions?: string): string;
export function stat(label: string, value: string | number, detail: string, tone?: string): string;
export function empty(title: string, text: string, action?: string): string;
export function table(headers: string[], rows: string[][]): string;
export function renderConsoleFrame(shell: {
  admin: boolean; brand: string; area: string; role: string; navigation: string;
  guide: string; initial: string; name: string; email: string; logout: string; menu: string;
  breadcrumb: string; title: string; badge: string; footer: string;
}, content: string): string;
