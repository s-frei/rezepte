import { redirect } from '@sveltejs/kit';
import { collectionsHref } from '#lib/collections/links.js';

/** The address above a collection's own, typed or cut short: their overview. */
export const load = () => redirect(307, collectionsHref());
