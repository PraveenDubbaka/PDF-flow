import { File, FileText, Image, Sheet } from 'lucide-react';
import { attachmentExtension, isImageAttachment, isPdfAttachment } from '@/lib/pdfAttachments';
import { cn } from '@/lib/utils';

export function PdfAttachmentIcon({ name, mimeType, className }: { name: string; mimeType: string; className?: string }) {
  const props = { className: cn('h-4 w-4', className), 'aria-hidden': true };
  if (isPdfAttachment({ name, mimeType })) return <FileText {...props} />;
  if (isImageAttachment({ name, mimeType })) return <Image {...props} />;
  if (['xls', 'xlsx', 'csv'].includes(attachmentExtension(name))) return <Sheet {...props} />;
  return <File {...props} />;
}
