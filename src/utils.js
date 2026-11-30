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
