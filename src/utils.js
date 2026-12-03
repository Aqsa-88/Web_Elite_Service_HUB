export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDate(val) {
  if (!val) return '-';
  const d = typeof val?.toDate === 'function' ? val.toDate() : new Date(val);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function getServiceImageSrc(s) {
  const b64 = s?.image_base64 || s?.imageBase64;
  if (b64) {
    const cleaned = String(b64).trim();
    if (/^[A-Za-z0-9+/=\s]+$/.test(cleaned)) {
      return `data:image/jpeg;base64,${cleaned}`;
    }
    return '';
  }
  const url = s?.image_url || s?.imageUrl;
  if (url && /^https?:\/\//i.test(String(url).trim())) {
    return String(url).trim();
  }
  return '';
}

export function isBoostActive(s, now = new Date()) {
  const featured = Boolean(s?.is_featured ?? s?.isFeatured);
  if (!featured) return false;
  const rawExp = s?.boost_expires_at ?? s?.boostExpiresAt;
  if (!rawExp) return true;
  const expDate = typeof rawExp?.toDate === 'function' ? rawExp.toDate() : new Date(rawExp);
  if (Number.isNaN(expDate.getTime())) return false;
  return expDate.getTime() > now.getTime();
}

export function buildSlotDocId(serviceId, scheduledDate, scheduledTime) {
  const raw = `${serviceId || ''}_${scheduledDate || ''}_${scheduledTime || ''}`;
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function extractNumericPrice(raw) {
  const cleaned = String(raw ?? '').replace(/,/g, '');
  const match = cleaned.match(/[\d]+(?:\.\d+)?/);
  return match ? Number.parseFloat(match[0]) || 0 : 0;
}

export function computeAdminWalletMetrics(transactions = [], commissions = []) {
  let commissionEarned = 0;
  let boostRevenue = 0;
  let refundedTotal = 0;
  let grossBookingVolume = 0;

  // Prefer verified admin_commissions ledger when present, otherwise fall back to transaction rows
  const recordedBookingIds = new Set();
  const refundedBookingIds = new Set();
  for (const c of commissions) {
    if (c?.bookingId) recordedBookingIds.add(c.bookingId);
    const fee = Number.parseFloat(c?.platformFee ?? 0) || 0;
    const gross = Number.parseFloat(c?.grossAmount ?? 0) || 0;
    if (String(c?.status || '').toLowerCase() === 'refunded') {
      if (c?.bookingId) refundedBookingIds.add(c.bookingId);
      refundedTotal += fee;
    } else {
      commissionEarned += fee;
      grossBookingVolume += gross;
    }
  }

  for (const t of transactions) {
    const title = String(t?.title || '');
    const lowerTitle = title.toLowerCase();
    const status = String(t?.status || 'Completed').toLowerCase();
    const numeric = extractNumericPrice(t?.amount);
    if (lowerTitle.startsWith('ad boost') || t?.isAdBoost === true) {
      if (status === 'completed') boostRevenue += numeric;
      continue;
    }
    if (status === 'refunded') {
      // Avoid triple-counting refunds when commission ledger or companion Refund Issued log already recorded the booking
      if (lowerTitle.startsWith('refund issued:') && t?.bookingId && refundedBookingIds.has(t.bookingId)) {
        continue;
      }
      if (!t?.bookingId || !refundedBookingIds.has(t.bookingId)) {
        if (t?.bookingId) refundedBookingIds.add(t.bookingId);
        refundedTotal += numeric;
      }
      continue;
    }
    if (status === 'completed' && !recordedBookingIds.has(t?.bookingId)) {
      const hasExplicitFee =
        t?.platformFee !== undefined && t?.platformFee !== null && t?.platformFee !== '';
      const isZeroFee = t?.isTip === true || Number(t?.commissionRate) === 0;
      const fee = hasExplicitFee
        ? (Number.parseFloat(t.platformFee) || 0)
        : (isZeroFee ? 0 : Number((numeric * 0.1).toFixed(2)));
      commissionEarned += fee;
      if (!isZeroFee) grossBookingVolume += numeric;
    }
  }

  const netWalletBalance = Number(
    (commissionEarned + boostRevenue).toFixed(2)
  );
  return {
    commissionEarned: Number(commissionEarned.toFixed(2)),
    boostRevenue: Number(boostRevenue.toFixed(2)),
    refundedTotal: Number(refundedTotal.toFixed(2)),
    grossBookingVolume: Number(grossBookingVolume.toFixed(2)),
    netWalletBalance,
  };
}

export function computeOverviewAnalytics(services = [], bookings = []) {
  const categoryCounts = new Map();
  for (const s of services) {
    const rawCat = String(s?.category_id || s?.categoryId || 'Other').trim() || 'Other';
    categoryCounts.set(rawCat, (categoryCounts.get(rawCat) || 0) + 1);
  }
  const totalServices = services.length || 1;
  const categoryDistribution = Array.from(categoryCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, count]) => ({
      name,
      count,
      pct: Math.round((count / totalServices) * 100),
    }));

  let pending = 0;
  let activeOrConfirmed = 0;
  let completed = 0;
  let cancelledOrRefunded = 0;
  for (const b of bookings) {
    const st = String(b?.bookingStatus || 'Pending').trim().toLowerCase();
    if (st === 'completed') completed += 1;
    else if (st === 'confirmed' || st === 'active') activeOrConfirmed += 1;
    else if (st === 'cancelled' || st === 'refunded') cancelledOrRefunded += 1;
    else pending += 1;
  }

  return {
    categoryDistribution,
    bookingBreakdown: {
      pending,
      activeOrConfirmed,
      completed,
      cancelledOrRefunded,
      total: bookings.length,
    },
  };
}

export function buildCsvText(headers, rows) {
  const sanitizeCell = (v) => {
    const str = String(v ?? '');
    // Neutralize CSV/Excel formula injection (=, +, -, @, tab, CR)
    return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  };
  const csvEscape = (v) => `"${sanitizeCell(v).replace(/"/g, '""')}"`;
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ];
  return lines.join('\n');
}
