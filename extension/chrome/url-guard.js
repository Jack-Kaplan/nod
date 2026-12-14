const blockedSuffixes = ['.localhost', '.local', '.internal', '.home.arpa'];

function isPublicIpv4(address) {
  const octets = address.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }
  const [a, b, c] = octets;
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function isPrivateIpv6(hostname) {
  const cleaned = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (cleaned === '::' || cleaned === '::1') return true;
  if (cleaned.startsWith('::ffff:')) {
    const mapped = cleaned.slice('::ffff:'.length);
    if (mapped.includes('.')) return !isPublicIpv4(mapped);
  }
  const first = cleaned.split(':')[0] || '';
  if (/^f[cd][0-9a-f]{2}$/.test(first)) return true;
  if (/^fe[89ab][0-9a-f]$/.test(first)) return true;
  return cleaned.startsWith('ff');
}

export function checkPublicHttpUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'Invalid URL.' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'Only public http and https URLs are allowed.' };
  }
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || blockedSuffixes.some((s) => host.endsWith(s))) {
    return { ok: false, reason: 'Local and private addresses are not allowed.' };
  }
  if (/^\d+(?:\.\d+){3}$/.test(host)) {
    return isPublicIpv4(host)
      ? { ok: true, url: url.toString(), host }
      : { ok: false, reason: 'Private IPv4 addresses are not allowed.' };
  }
  if (host.includes(':')) {
    return isPrivateIpv6(host)
      ? { ok: false, reason: 'Private IPv6 addresses are not allowed.' }
      : { ok: true, url: url.toString(), host };
  }
  if (!host.includes('.')) {
    return { ok: false, reason: 'Internal hostnames are not allowed.' };
  }
  return { ok: true, url: url.toString(), host };
}
