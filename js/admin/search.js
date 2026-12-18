// FILE #749 · Admin search results page: every record this person may see · see docs/FILE-MAP.md
import { area, adminPages } from './shell.js';
import { searchPage } from '../search.js';

export async function render() {
  await searchPage(area(), { scope: 'admin', pages: adminPages, pagesKey: 'admin_pages', pagesLabel: 'Admin screens' });
  const top = document.querySelector('[data-admin-search] input'); const q = new URLSearchParams(location.search).get('q');
  if (top && q) top.value = q;
}
