// Hides one-time codes in email subjects that staff pages list (System status, Email health).
// Why: sign-in emails carry the 6-digit code in the subject ("123456 is your Sheetal sign-in code"); a staff member who can open those
// pages must never be able to read another person's code and pass their second sign-in step.
// Rules: any run of 4 to 8 digits standing alone becomes dots of the same length; other text stays as it is (invoice numbers keep their
// letters, e.g. INV-2026-0001 is left alone because its digits are joined to other characters).

const LONE_DIGITS = /(?<![\w-])\d{4,8}(?![\w-])/g;

export const maskCodes = (subject: string) => subject.replace(LONE_DIGITS, (d) => "•".repeat(d.length));

/** A search text that is mostly digits could be used to guess a code by searching subjects, so such searches skip the subject. */
export const mayLookLikeCode = (q: string) => /\d{4,}/.test(q);
