// A one-page payslip as a real PDF file, written by hand (no library): A4, Helvetica, a few lines and rules.
// Where it fits: payroll.service.ts calls payslipPdf() for GET /people/payslips/:id/pdf (the person's own payslip, or a manager's view).
// How it works: PDF 1.4 with two standard fonts (Helvetica, Helvetica-Bold), one content stream and a cross-reference table with exact byte offsets.
// Rules: standard fonts hold Latin letters only, so any other character (Nepali script) prints as "?" in the PDF; the on-screen payslip shows it in full.
// Amounts are paisa in, "Rs. 12,345.50" out.

export interface PdfPayslip {
  business: string; month: string; name: string; role?: string | null; panNo?: string | null; ssfNo?: string | null;
  workingDays: number; paidDays: number; unpaidDays: number;
  earnings: { label: string; paisa: bigint }[];
  deductions: { label: string; paisa: bigint }[];
  employerSsfPaisa: bigint; netPaisa: bigint; paidOn?: string | null; method?: string | null;
}

export const rs = (p: bigint) => {
  const n = Number(p) / 100;
  return `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
const ascii = (t: string) => t.replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7E]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthWord = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1] ?? m} ${m.slice(0, 4)}`;

export function payslipPdf(s: PdfPayslip): Buffer {
  const ops: string[] = [];
  const text = (x: number, y: number, t: string, size = 10, bold = false, right = false) => {
    const w = right ? ascii(t).length * size * 0.54 : 0;   // rough width of Helvetica digits and letters
    ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${(x - w).toFixed(1)} ${y} Td (${ascii(t)}) Tj ET`);
  };
  const rule = (y: number, x1 = 50, x2 = 545) => ops.push(`0.8 g ${x1} ${y} ${x2 - x1} 0.6 re f 0 g`);
  let y = 790;
  text(50, y, s.business, 16, true); y -= 20;
  text(50, y, `Payslip for ${monthWord(s.month)}`, 12); y -= 12; rule(y); y -= 22;
  text(50, y, "Name", 9); text(130, y, s.name, 11, true); y -= 15;
  if (s.role) { text(50, y, "Role", 9); text(130, y, s.role, 10); y -= 15; }
  if (s.panNo) { text(50, y, "PAN", 9); text(130, y, s.panNo, 10); y -= 15; }
  if (s.ssfNo) { text(50, y, "SSF no.", 9); text(130, y, s.ssfNo, 10); y -= 15; }
  text(50, y, "Days", 9); text(130, y, `${s.workingDays} working days, ${s.paidDays} paid, ${s.unpaidDays} unpaid`, 10); y -= 12; rule(y); y -= 20;
  const block = (title: string, rows: { label: string; paisa: bigint }[]) => {
    text(50, y, title, 11, true); y -= 16;
    for (const r of rows) { text(60, y, r.label, 10); text(545, y, rs(r.paisa), 10, false, true); y -= 14; }
    const total = rows.reduce((t, r) => t + r.paisa, 0n);
    rule(y + 8, 300, 545); text(60, y - 4, `Total ${title.toLowerCase()}`, 10, true); text(545, y - 4, rs(total), 10, true, true); y -= 26;
  };
  block("Earnings", s.earnings);
  block("Deductions", s.deductions.length ? s.deductions : [{ label: "None", paisa: 0n }]);
  rule(y + 12); text(50, y - 6, "Net pay", 14, true); text(545, y - 6, rs(s.netPaisa), 14, true, true); y -= 30;
  if (s.employerSsfPaisa > 0n) { text(50, y, `Employer SSF contribution (paid by the business on top of the above): ${rs(s.employerSsfPaisa)}`, 9); y -= 14; }
  if (s.paidOn) { text(50, y, `Paid on ${s.paidOn}${s.method ? ` by ${s.method}` : ""}`, 9); y -= 14; }
  text(50, 60, "This payslip was made by Sheetal. Keep it for your records.", 8);

  const stream = ops.join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
