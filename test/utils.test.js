import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCsvText, buildSlotDocId, computeAdminWalletMetrics, computeOverviewAnalytics, esc, formatDate, getServiceImageSrc, isBoostActive } from '../src/utils.js';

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

test('getServiceImageSrc supports base64 and https URLs while blocking unsafe protocols', () => {
  assert.equal(getServiceImageSrc({ image_base64: 'abc=' }), 'data:image/jpeg;base64,abc=');
  assert.equal(getServiceImageSrc({ image_base64: 'abc" onerror="alert(1)' }), '');
  assert.equal(getServiceImageSrc({ imageUrl: 'https://example.com/a.jpg' }), 'https://example.com/a.jpg');
  assert.equal(getServiceImageSrc({ imageUrl: 'javascript:alert(1)' }), '');
  assert.equal(getServiceImageSrc({}), '');
});

test('buildCsvText quotes cells, escapes quotes, and prevents formula injection', () => {
  const csv = buildCsvText(['Title', 'Price'], [['Heater "Pro"', '1500'], ['=CMD("calc")', '+100']]);
  assert.equal(csv, '"Title","Price"\n"Heater ""Pro""","1500"\n"\'=CMD(""calc"")","\'+100"');
});

test('isBoostActive detects active, expired, and non-featured services', () => {
  const now = new Date('2026-06-15T00:00:00Z');
  assert.equal(isBoostActive({ is_featured: true, boost_expires_at: '2026-06-20T00:00:00Z' }, now), true);
  assert.equal(isBoostActive({ is_featured: true, boost_expires_at: '2026-06-10T00:00:00Z' }, now), false);
  assert.equal(isBoostActive({ is_featured: false, boost_expires_at: '2026-06-20T00:00:00Z' }, now), false);
  assert.equal(isBoostActive({ is_featured: true }, now), true);
});

test('buildSlotDocId normalizes service slot key cleanly', () => {
  assert.equal(
    buildSlotDocId('svc 1', '15 Jun 2026', '10:00 AM'),
    'svc_1_15_Jun_2026_10_00_AM'
  );
});

test('computeAdminWalletMetrics calculates 10% commissions and Ad Boost totals accurately', () => {
  const commissions = [
    { bookingId: 'b1', grossAmount: 5000, platformFee: 500, status: 'Credited' },
    { bookingId: 'b2', grossAmount: 2000, platformFee: 200, status: 'Refunded' },
  ];
  const transactions = [
    { bookingId: 'b1', title: 'AC Service (Debit Card)', amount: '5000', platformFee: 500, status: 'Completed' },
    { bookingId: 'b3', title: 'Legacy Cleaning (JazzCash)', amount: '3000 / Per Service', status: 'Completed' },
    { title: 'Ad Boost (7 Days - Card): Car Rental', amount: '500', status: 'Completed' },
  ];
  const res = computeAdminWalletMetrics(transactions, commissions);
  assert.equal(res.commissionEarned, 800);
  assert.equal(res.boostRevenue, 500);
  assert.equal(res.refundedTotal, 200);
  assert.equal(res.netWalletBalance, 1300);
});

test('computeOverviewAnalytics aggregates category distribution and booking pipeline', () => {
  const services = [
    { category_id: 'Electrician' },
    { category_id: 'Electrician' },
    { category_id: 'Plumber' },
    { category_id: 'AC Repair' },
  ];
  const bookings = [
    { bookingStatus: 'Pending' },
    { bookingStatus: 'Confirmed' },
    { bookingStatus: 'Completed' },
    { bookingStatus: 'Cancelled' },
  ];
  const out = computeOverviewAnalytics(services, bookings);
  assert.equal(out.categoryDistribution[0].name, 'Electrician');
  assert.equal(out.categoryDistribution[0].pct, 50);
  assert.equal(out.bookingBreakdown.total, 4);
  assert.equal(out.bookingBreakdown.completed, 1);
  assert.equal(out.bookingBreakdown.cancelledOrRefunded, 1);
});

test('computeAdminWalletMetrics keeps 0-fee tips untaxed and deduplicates refunds', () => {
  const out = computeAdminWalletMetrics(
    [
      {
        title: 'Customer Tip',
        amount: '500',
        platformFee: 0,
        commissionRate: 0,
        isTip: true,
        status: 'Completed',
        bookingId: 'b-tip',
      },
      {
        title: 'AC Repair',
        amount: '1000',
        bookingId: 'b-ref',
        status: 'Refunded',
      },
      {
        title: 'Refund Issued: AC Repair',
        amount: '1000',
        bookingId: 'b-ref',
        status: 'Refunded',
      },
    ],
    []
  );
  assert.equal(out.commissionEarned, 0);
  assert.equal(out.netWalletBalance, 0);
  assert.equal(out.refundedTotal, 1000);
});
