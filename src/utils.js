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
