function redactPreview(value, secrets) {
  let text = value;
  for (const secret of secrets)
    if (typeof secret === 'string' && secret.length >= 8)
      for (const variant of [secret, encodeURIComponent(secret)])
        text = text.replaceAll(variant, '[redacted]');
  return text;
}

export function assistantNotificationPreview(message, secrets = []) {
  const redact = typeof secrets === 'function' ? secrets : (value) => redactPreview(value, secrets);
  function plain(value) {
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    const source = redact(value).slice(0, 16_384);
    const text = source
      .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
        if (!entity.startsWith('#')) return entities[entity.toLowerCase()] || match;
        const code =
          entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      })
      .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
      .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
      .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g, '')
      .replace(/^\s*\[[^\]\n]+\]:[^\n]*$/gm, '')
      .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, '$1')
      .replace(/!?\[([^\]\n]+)\]\[[^\]\n]*\]/g, '$1')
      .replace(/<[A-Za-z/!?][^>]*>/g, '')
      .replace(/\bhttps?:\/\/[^\s<>()]+/gi, (url) => {
        try {
          return new URL(url).hostname;
        } catch {
          return '';
        }
      })
      .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-+*]\s+|\d+[.)]\s+)/gm, '')
      .replace(/(\*{1,3}|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=\S)([\s\S]*?\S)\1(?![\p{L}\p{N}_])/gu, '$2')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\\([\\`*_{}\[\]()#+.!-])/g, '$1')
      .replace(
        /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069]/g,
        '',
      );
    return redact(text.replace(/\s+/g, ' ').trim());
  }
  let text = plain(typeof message?.text === 'string' ? message.text : '');
  if (!text) {
    const attachments = Array.isArray(message?.attachments) ? message.attachments : [];
    const name =
      attachments.length === 1 && typeof attachments[0]?.name === 'string'
        ? plain(attachments[0].name)
        : '';
    text =
      attachments.length > 1
        ? `Shared ${attachments.length} attachments.`
        : name
          ? `Shared ${name}`
          : attachments.length
            ? 'Shared an attachment.'
            : 'You have a new message from Nod.';
  }
  const characters = Array.from(text);
  return characters.length > 240 ? `${characters.slice(0, 239).join('').trimEnd()}…` : text;
}

export function isQuietTime(preferences, now = new Date()) {
  if (!preferences.quietHoursEnabled) return false;
  const current = new Intl.DateTimeFormat('en-GB', {
    timeZone: preferences.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const { quietStart, quietEnd } = preferences;
  return (
    quietStart !== quietEnd &&
    (quietStart < quietEnd
      ? current >= quietStart && current < quietEnd
      : current >= quietStart || current < quietEnd)
  );
}
