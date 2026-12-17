/**
 * Redaction runs before anything is stored: memory is for lessons, not for people's
 * contact details or secrets. Each match is replaced with a typed placeholder so the
 * sentence keeps its meaning ("the client at [email] asked…").
 *
 * Order matters: secrets and IBANs first, so a phone pattern never eats part of them.
 */

interface Rule {
  label: string;
  pattern: RegExp;
  accept?: (match: string) => boolean;
}

function luhn(digits: string): boolean {
  const d = digits.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

const RULES: Rule[] = [
  { label: 'secret', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { label: 'secret', pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]+@/gi },
  { label: 'secret', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
  { label: 'secret', pattern: /\b(?:password|passwd|pwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi },
  { label: 'secret', pattern: /\b(?:sk|pk|rk)[-_](?:live_|test_)?[A-Za-z0-9_-]{16,}\b/g },
  { label: 'secret', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { label: 'secret', pattern: /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g },
  { label: 'secret', pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { label: 'secret', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { label: 'secret', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'secret', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { label: 'iban', pattern: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g },
  { label: 'card', pattern: /\b(?:\d[ -]?){13,19}\b/g, accept: luhn },
  { label: 'email', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { label: 'id', pattern: /\b[XYZ]?\d{7,8}[A-Z]\b/g },
  { label: 'id', pattern: /\b[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]\b/g },
  { label: 'phone', pattern: /(?:\+\d{1,3}[ .-]?)?\(?\d{2,4}\)?(?:[ .-]?\d{2,4}){2,4}\b/g, accept: (m) => m.replace(/\D/g, '').length >= 9 },
];

export interface Redaction {
  text: string;
  redacted: Record<string, number>;
}

export function redact(input: string): Redaction {
  const redacted: Record<string, number> = {};
  let text = input;
  for (const rule of RULES) {
    text = text.replace(rule.pattern, (match) => {
      if (rule.accept && !rule.accept(match)) return match;
      redacted[rule.label] = (redacted[rule.label] ?? 0) + 1;
      return `[${rule.label}]`;
    });
  }
  return { text, redacted };
}
