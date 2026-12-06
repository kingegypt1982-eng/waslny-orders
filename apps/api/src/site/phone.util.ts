import { isPhoneNumber } from 'class-validator';

const ARABIC_INDIC = /[\u0660-\u0669]/g;
const EXTENDED_ARABIC_INDIC = /[\u06f0-\u06f9]/g;

/** Convert Arabic-Indic digits to ASCII and strip every separator. */
export function asciiDigits(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(ARABIC_INDIC, (digit) =>
      String(digit.charCodeAt(0) - 0x0660),
    )
    .replace(EXTENDED_ARABIC_INDIC, (digit) =>
      String(digit.charCodeAt(0) - 0x06f0),
    );
}

function phoneCandidates(value: string): string[] {
  const compact = asciiDigits(value)
    .replace(/[^\d+]/g, '')
    .trim();
  if (!compact) return [];

  const digits = compact.replace(/\+/g, '');
  const candidates: string[] = [];
  // Prefer the canonical E.164 form; `010…` is also accepted by
  // libphonenumber, but storing local format would break dedup/wa.me links.
  if (digits.startsWith('00')) candidates.push(`+${digits.slice(2)}`);
  if (digits.startsWith('0')) candidates.push(`+20${digits.slice(1)}`);
  if (digits.startsWith('20')) candidates.push(`+${digits}`);
  if (digits.length === 10 && digits.startsWith('1')) {
    candidates.push(`+20${digits}`);
  }
  candidates.push(compact);
  return [...new Set(candidates)];
}

/**
 * Normalize a user-entered Egyptian phone to E.164 (`+20…`). Invalid input is
 * returned compacted so `@IsPhoneNumber('EG')` still rejects it with an Arabic
 * validation message. Mobile and landline numbers are both accepted.
 */
export function normalizeEgyptianPhone(value: unknown): string {
  const candidates = phoneCandidates(typeof value === 'string' ? value : '');
  const valid = candidates.find((candidate) => isPhoneNumber(candidate, 'EG'));
  if (valid) return valid;
  return asciiDigits(value)
    .replace(/[^\d+]/g, '')
    .trim();
}

/** Keep only digits so a WhatsApp number can be used in wa.me links. */
export function normalizeWhatsappNumber(value: unknown): string {
  return asciiDigits(value).replace(/\D/g, '');
}
