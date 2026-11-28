import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCsvText, esc, formatDate, getServiceImageSrc } from '../src/utils.js';

test('esc escapes HTML special characters safely', () => {
  assert.equal(esc('<script>"hi"&\'x\'</script>'), '&lt;script&gt;&quot;hi&quot;&amp;&#39;x&#39;&lt;/script&gt;');
  assert.equal(esc(null), '');
});

test('formatDate handles Firestore timestamps and invalid dates', () => {
  assert.equal(formatDate(null), '-');
  assert.equal(formatDate('not-a-date'), '-');
  const fakeTs = { toDate: () => new Date('2026-06-15T00:00:00Z') };
  assert.match(formatDate(fakeTs), /Jun 15, 2026/);
});

test('getServiceImageSrc supports base64 and https URLs', () => {
  assert.equal(getServiceImageSrc({ image_base64: 'abc' }), 'data:image/jpeg;base64,abc');
  assert.equal(getServiceImageSrc({ imageUrl: 'https://example.com/a.jpg' }), 'https://example.com/a.jpg');
  assert.equal(getServiceImageSrc({}), '');
});

test('buildCsvText quotes cells and escapes inner quotes', () => {
  const csv = buildCsvText(['Title', 'Price'], [['Heater "Pro"', '1500']]);
  assert.equal(csv, '"Title","Price"\n"Heater ""Pro""","1500"');
});
