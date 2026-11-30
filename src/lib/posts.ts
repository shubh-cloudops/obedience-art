import { getCollection } from 'astro:content';
import { PILLARS, type PillarKey } from './site';

/**
 * Series hidden from the site (no page, no links) until their first post is published.
 * Shub, 2026-11-30: the empty Obedience Test page drew "obedience test game" searchers; hide it for now.
 */
const HIDE_WHEN_EMPTY: PillarKey[] = ['obedience-test'];

/** Series that get a page and links: every series, minus the hidden ones that have no posts yet. */
export async function getVisiblePillars(): Promise<PillarKey[]> {
  const used = new Set((await getPosts()).map((p) => p.data.pillar));
  return (Object.keys(PILLARS) as PillarKey[]).filter((k) => !HIDE_WHEN_EMPTY.includes(k) || used.has(k));
}

/** Published posts, newest first. Drafts show only in `npm run dev`. */
export async function getPosts() {
  const posts = await getCollection('posts', ({ data }) => import.meta.env.DEV || !data.draft);
  return posts.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
}
