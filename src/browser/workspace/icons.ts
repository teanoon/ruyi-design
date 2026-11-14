const paths = {
  play: '<path d="m8 4 13 8-13 8z"/>',
  share: '<path d="M12 16V3m-4 4 4-4 4 4M5 12v8h14v-8"/>',
  history: '<path d="M3 11a9 9 0 1 1 3 7M3 4v7h7M12 7v5l3 2"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  pointer: '<path d="m5 3 14 10-7 1-3 7z"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
};
export function icon(name: keyof typeof paths) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.65'); svg.setAttribute('aria-hidden', 'true'); svg.innerHTML = paths[name]; return svg;
}
export function avatar(name: string, id = '', owner = false) {
  const node = document.createElement('span'); node.className = 'member-avatar';
  if (owner || id === 'owner') node.classList.add('avatar-owner');
  else if ([...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 2) node.classList.add('avatar-ochre');
  node.textContent = name.slice(0, 1); node.setAttribute('aria-hidden', 'true'); return node;
}
