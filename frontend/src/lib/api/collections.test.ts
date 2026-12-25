import { describe, expect, it } from 'vitest';
import { collectionPictureUrl } from './collections';

describe('collectionPictureUrl', () => {
	it('builds the file route', () => {
		expect(collectionPictureUrl('c1', 'p1', 'thumb')).toBe('/collection-pictures/c1/p1/thumb.jpg');
	});
});
