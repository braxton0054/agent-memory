import mammoth from 'mammoth';

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function isDocxFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return file.type === DOCX_MIME || lowerName.endsWith('.docx');
}

export function isLegacyDocFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return file.type === 'application/msword' || (lowerName.endsWith('.doc') && !lowerName.endsWith('.docx'));
}

function serializeElement(node: Node, out: string[]): void {
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (tag === 'table') {
    const rows = Array.from(el.querySelectorAll('tr'));
    for (const row of rows) {
      const cells = Array.from(row.querySelectorAll('th, td'))
        .map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim())
        .filter((text) => text.length > 0);
      if (cells.length > 0) {
        out.push(cells.join(' | '));
      }
    }
    out.push('');
    return;
  }

  if (tag === 'ul' || tag === 'ol') {
    const items = Array.from(el.querySelectorAll(':scope > li'));
    items.forEach((li, index) => {
      const text = (li.textContent || '').replace(/\s+/g, ' ').trim();
      if (text) {
        out.push(tag === 'ol' ? `${index + 1}. ${text}` : `- ${text}`);
      }
    });
    out.push('');
    return;
  }

  if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'blockquote'].includes(tag)) {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) {
      out.push(text);
    }
    return;
  }

  for (const child of Array.from(el.childNodes)) {
    serializeElement(child, out);
  }
}

/**
 * Extracts readable text (preserving table rows as pipe-delimited lines)
 * from a .docx file entirely in the browser using an inert DOMParser document.
 */
export async function extractDocxText(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();

  try {
    const htmlResult = await mammoth.convertToHtml({ arrayBuffer });
    if (htmlResult.value && typeof DOMParser !== 'undefined') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlResult.value, 'text/html');
      const lines: string[] = [];
      for (const child of Array.from(doc.body.childNodes)) {
        serializeElement(child, lines);
      }
      const structured = lines
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (structured) return structured;
    }
  } catch {
    // Fall back to raw text extraction below
  }

  const rawResult = await mammoth.extractRawText({ arrayBuffer });
  return (rawResult.value || '').replace(/\n{3,}/g, '\n\n').trim();
}

export function createTextFileFromDocx(file: File, text: string): File {
  const baseName = file.name.replace(/\.docx$/i, '').trim() || 'document';
  const safeName = `${baseName}.txt`;
  return new File([text], safeName, { type: 'text/plain;charset=utf-8' });
}
