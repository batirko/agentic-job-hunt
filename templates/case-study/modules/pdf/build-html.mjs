// Claude generated.
// Renders deliverable.md to deliverable.html with print styling, for PDF export.
//
// Usage:
//   npm install
//   node build-html.mjs
//   node {{JOB_HUNT}}/generate-pdf.mjs deliverable.html deliverable.pdf --format=a4
//
// The authorship marker on line 1 is dropped so it doesn't print.
import { marked } from 'marked';
import { readFile, writeFile } from 'fs/promises';

const src = await readFile('deliverable.md', 'utf-8');
const md = src.replace(/^(Claude generated|User written)[^\n]*\n+/, '');

marked.setOptions({ gfm: true, breaks: false });
const body = marked.parse(md);

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  :root { --ink:#1a1a1a; --muted:#555; --rule:#d9d9d9; --accent:#0b4f6c; --thead:#f2f2f2; }
  * { box-sizing: border-box; }
  @page { margin: 18mm 16mm; }
  body {
    font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif;
    color: var(--ink); background: #fff; font-size: 10.5pt; line-height: 1.5;
    max-width: 760px; margin: 0 auto; padding: 0;
  }
  h1 { font-size: 21pt; line-height: 1.2; margin: 0 0 4px; }
  h2 { font-size: 14pt; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 2px solid var(--rule); }
  h3 { font-size: 11.5pt; margin: 16px 0 4px; color: var(--accent); }
  p { margin: 6px 0; }
  ul, ol { margin: 6px 0; padding-left: 20px; }
  li { margin: 3px 0; }
  strong { font-weight: 650; }
  hr { border: none; border-top: 1px solid var(--rule); margin: 18px 0; }
  table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 9.5pt; }
  th, td { border: 1px solid var(--rule); padding: 5px 8px; text-align: left; vertical-align: top; }
  thead th { background: var(--thead); font-weight: 650; }
  img { max-width: 100%; }
  h2, h3 { break-after: avoid; }
  table, tr, img { break-inside: avoid; }
</style>
</head>
<body>
${body}
</body>
</html>`;

await writeFile('deliverable.html', html, 'utf-8');
console.log('wrote deliverable.html');
