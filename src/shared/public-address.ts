export function isPublicIpv4Address(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  )
    return false;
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

const blockedHostSuffixes = ['.localhost', '.local', '.internal', '.home.arpa'];

function isPrivateIpv6(hostname: string): boolean {
  const cleaned = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (cleaned === '::' || cleaned === '::1') return true;
  if (cleaned.startsWith('::ffff:')) {
    const mapped = cleaned.slice('::ffff:'.length);
    if (mapped.includes('.')) return !isPublicIpv4Address(mapped);
  }
  const first = cleaned.split(':')[0] ?? '';
  if (/^f[cd][0-9a-f]{2}$/.test(first)) return true;
  if (/^fe[89ab][0-9a-f]$/.test(first)) return true;
  if (cleaned.startsWith('ff')) return true;
  return false;
}

export function isPublicHttpUrl(
  raw: string,
): { ok: true; url: URL; host: string } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'Enter a valid http or https URL.' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'Only public http and https websites are allowed.' };
  }
  const hostname = url.hostname.toLowerCase();
  if (!hostname) return { ok: false, reason: 'The URL has no host.' };
  if (hostname === 'localhost' || blockedHostSuffixes.some((suffix) => hostname.endsWith(suffix))) {
    return { ok: false, reason: 'Local and private network addresses are not allowed.' };
  }
  if (/^\d+(?:\.\d+){3}$/.test(hostname)) {
    if (!isPublicIpv4Address(hostname)) {
      return { ok: false, reason: 'Private or loopback IP addresses are not allowed.' };
    }
    return { ok: true, url, host: hostname };
  }
  if (hostname.includes(':')) {
    if (isPrivateIpv6(hostname)) {
      return { ok: false, reason: 'Private or loopback IPv6 addresses are not allowed.' };
    }
    return { ok: true, url, host: hostname };
  }
  if (!hostname.includes('.')) {
    return { ok: false, reason: 'Single-label internal hostnames are not allowed.' };
  }
  return { ok: true, url, host: hostname };
}
