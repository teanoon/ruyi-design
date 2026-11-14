export const ARCHIVE_DISCUSSIONS_PER_PAGE = 20;
/** Discussion IDs retain their global ordering; pagination never renumbers them. */
export function discussionPage(ids: readonly string[], requestedPage: number, selectedId?: string, followSelection = false) {
  const pages = Math.max(1, Math.ceil(ids.length / ARCHIVE_DISCUSSIONS_PER_PAGE));
  const selectedIndex = selectedId ? ids.indexOf(selectedId) : -1;
  const requested = Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1;
  const page = followSelection && selectedIndex >= 0 ? Math.floor(selectedIndex / ARCHIVE_DISCUSSIONS_PER_PAGE) + 1 : Math.min(pages, Math.max(1, requested));
  const start = (page - 1) * ARCHIVE_DISCUSSIONS_PER_PAGE;
  return { page, pages, start, ids: ids.slice(start, start + ARCHIVE_DISCUSSIONS_PER_PAGE) };
}
