import { mountTeamReview } from './app.js';

const url = new URL(location.href);
const scene = url.searchParams.get('state') ?? 'guest';
const device = url.searchParams.get('device');

mountTeamReview(document, 'guest', { websiteDemo: { scene, device } });
