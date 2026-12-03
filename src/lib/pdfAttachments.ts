export interface PdfAttachment {
  name: string;
  size: number;
  mimeType: string;
  dataUrl: string;
  lastModified?: number;
}

// Prototype limits and accepted types live together so product can change them in one place.
export const FILE_ATTACHMENT_RULES = {
  maxBytes: 25 * 1024 * 1024,
  helperText: 'PDF, images, Word, Excel or CSV · up to 25 MB',
  accept: '.pdf,.png,.jpg,.jpeg,.gif,.webp,.svg,.doc,.docx,.xls,.xlsx,.csv',
} as const;

const EXTENSION_MIME_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
};

const SUPPORTED_MIME_TYPES = new Set(Object.values(EXTENSION_MIME_TYPES));

export function attachmentExtension(name: string): string {
  return name.toLowerCase().split('.').pop() ?? '';
}

export function validateAttachmentFile(file: Pick<File, 'name' | 'size' | 'type'>): string | null {
  const extension = attachmentExtension(file.name);
  if (!SUPPORTED_MIME_TYPES.has(file.type) && !EXTENSION_MIME_TYPES[extension]) {
    return 'This file type isn’t supported. Choose a PDF, image, Word, Excel or CSV file.';
  }
  if (file.size > FILE_ATTACHMENT_RULES.maxBytes) {
    return 'This file is too large. Choose a file up to 25 MB.';
  }
  return null;
}

export async function readPdfAttachment(file: File): Promise<PdfAttachment> {
  const validationError = validateAttachmentFile(file);
  if (validationError) throw new Error(validationError);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Unable to read this file. Please try again.'));
    reader.readAsDataURL(file);
  });
  return {
    name: file.name,
    size: file.size,
    mimeType: file.type || EXTENSION_MIME_TYPES[attachmentExtension(file.name)] || 'application/octet-stream',
    dataUrl,
    lastModified: file.lastModified,
  };
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function attachmentTooltip(attachment: PdfAttachment): string {
  return `${attachment.name} · ${formatAttachmentSize(attachment.size)}`;
}

export function isPdfAttachment(attachment: Pick<PdfAttachment, 'name' | 'mimeType'>): boolean {
  return attachment.mimeType === 'application/pdf' || attachmentExtension(attachment.name) === 'pdf';
}

export function isImageAttachment(attachment: Pick<PdfAttachment, 'name' | 'mimeType'>): boolean {
  return attachment.mimeType.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(attachmentExtension(attachment.name));
}

export function attachmentDataToBytes(dataUrl: string): Uint8Array {
  const separator = dataUrl.indexOf(',');
  if (separator < 0) throw new Error('The attachment data is unavailable.');
  const metadata = dataUrl.slice(0, separator);
  const payload = dataUrl.slice(separator + 1);
  if (!metadata.includes(';base64')) return new TextEncoder().encode(decodeURIComponent(payload));
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function attachmentBlob(attachment: PdfAttachment): Blob {
  return new Blob([attachmentDataToBytes(attachment.dataUrl).slice().buffer], { type: attachment.mimeType });
}
