// The patterns of data a knowledge base page never holds (docs/dev/knowledge-base.md, "What never
// goes into the KB"). It finds shapes only: a name or an address passes.

const NATIONAL_ID = /\b(?:cmnd|cccd)\b\D{0,20}\b(?:\d{12}|\d{9})\b/i;
const ACCOUNT_NUMBER =
  /(?:\bstk\b|số tài khoản|so tai khoan|\baccount(?: number| no\.?)?)\D{0,20}\b\d{6,20}\b/i;
const CARD_CANDIDATE = /\b\d(?:[ -]?\d){12,18}\b/g;
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
];

function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

// What the text holds that a page must not, in words for the agent, or null.
export function sensitiveData(text: string): string | null {
  if (NATIONAL_ID.test(text)) return 'a national ID number';
  if (ACCOUNT_NUMBER.test(text)) return 'a bank account number';
  for (const match of text.matchAll(CARD_CANDIDATE)) {
    if (passesLuhn(match[0].replace(/\D/g, ''))) return 'a card number';
  }
  if (SECRETS.some((pattern) => pattern.test(text))) return 'a password, key or token';
  return null;
}
