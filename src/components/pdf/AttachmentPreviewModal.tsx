import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Download, Loader2, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { PdfAttachmentIcon } from '@/components/pdf/PdfAttachmentIcon';
import {
  attachmentBlob,
  attachmentDataToBytes,
  formatAttachmentSize,
  isImageAttachment,
  isPdfAttachment,
  type PdfAttachment,
} from '@/lib/pdfAttachments';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function AttachmentPdfPage({ pdf, pageNumber, name, availableWidth }: { pdf: PDFDocumentProxy; pageNumber: number; name: string; availableWidth: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void } | undefined;
    setFailed(false);
    const render = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      try {
        const page = await pdf.getPage(pageNumber);
        const base = page.getViewport({ scale: 1 });
        const scale = availableWidth > 0 ? Math.max(0.25, Math.min(2, (availableWidth - 48) / base.width)) : 1;
        const viewport = page.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({ scale: scale * ratio });
        canvas.width = Math.ceil(renderViewport.width);
        canvas.height = Math.ceil(renderViewport.height);
        canvas.style.width = `${Math.ceil(viewport.width)}px`;
        canvas.style.height = `${Math.ceil(viewport.height)}px`;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable.');
        if (cancelled) return;
        const task = page.render({ canvas, canvasContext: context, viewport: renderViewport });
        renderTask = task;
        await task.promise;
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    void render();
    return () => { cancelled = true; renderTask?.cancel(); };
  }, [availableWidth, pdf, pageNumber]);

  if (failed) return <div className="flex min-h-32 items-center justify-center border border-border bg-card p-4 text-[13px] text-foreground">Page {pageNumber} is unavailable.</div>;
  return <canvas ref={canvasRef} className="block max-w-full border border-border bg-card" role="img" aria-label={`${name} page ${pageNumber}`} />;
}

function AttachmentPdfPreview({ attachment }: { attachment: PdfAttachment }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const [retryToken, setRetryToken] = useState(0);
  const viewerRef = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let task: ReturnType<typeof pdfjs.getDocument> | undefined;
    setPdf(null);
    setError('');
    const open = async () => {
      try {
        const bytes = attachmentDataToBytes(attachment.dataUrl);
        task = pdfjs.getDocument({ data: bytes.slice() });
        const loaded = await task.promise;
        if (cancelled) { await task?.destroy(); return; }
        setPdf(loaded);
      } catch {
        if (!cancelled) setError('We couldn’t open this PDF. Try downloading it instead.');
      }
    };
    void open();
    return () => {
      cancelled = true;
      if (task) void task.destroy().catch(() => undefined);
    };
  }, [attachment.dataUrl, retryToken]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const measure = () => setAvailableWidth(viewer.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewer);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={viewerRef} className="min-h-0 flex-1 overflow-auto bg-muted/30" aria-label="PDF attachment pages">
      {!pdf && !error && <div className="flex h-full min-h-64 items-center justify-center gap-2 text-[13px] text-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" />Opening PDF…</div>}
      {error && <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 px-6 text-center"><p role="alert" className="text-[13px] text-foreground">{error}</p><Button variant="secondary" size="sm" onClick={() => setRetryToken((value) => value + 1)}><RefreshCw />Retry</Button></div>}
      {pdf && <div className="mx-auto flex w-max min-w-full flex-col items-center gap-6 p-6">{Array.from({ length: pdf.numPages }, (_, index) => index + 1).map((pageNumber) => <AttachmentPdfPage key={pageNumber} pdf={pdf} pageNumber={pageNumber} name={attachment.name} availableWidth={availableWidth} />)}</div>}
    </div>
  );
}

export function downloadPdfAttachment(attachment: PdfAttachment) {
  const url = URL.createObjectURL(attachmentBlob(attachment));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = attachment.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AttachmentPreviewModal({ attachment, onClose }: { attachment: PdfAttachment | null; onClose: () => void }) {
  const previewable = attachment && (isPdfAttachment(attachment) || isImageAttachment(attachment));
  return (
    <Dialog open={!!attachment} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined} data-testid="attachment-preview-modal" className="flex h-[min(760px,calc(100dvh-32px))] w-[960px] max-w-[calc(100vw-32px)] flex-col gap-0 rounded-[8px] border-border bg-card p-0 [&>button.absolute]:hidden">
        {attachment && <>
          <div className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-2">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-sm font-semibold text-foreground" title={attachment.name}>{attachment.name}</DialogTitle>
              <DialogDescription className="mt-0.5 text-xs text-foreground">{formatAttachmentSize(attachment.size)}</DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => downloadPdfAttachment(attachment)}><Download />Download</Button>
              <DialogClose asChild><Button variant="ghost" size="icon-sm" aria-label="Close attachment preview"><X /></Button></DialogClose>
            </div>
          </div>
          {isPdfAttachment(attachment) && <AttachmentPdfPreview key={attachment.dataUrl} attachment={attachment} />}
          {!isPdfAttachment(attachment) && isImageAttachment(attachment) && (
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/30 p-6">
              <img src={attachment.dataUrl} alt={attachment.name} className="max-h-full max-w-full object-contain" />
            </div>
          )}
          {!previewable && (
            <div className="flex min-h-0 flex-1 items-center justify-center bg-muted/30 p-6">
              <div className="flex w-full max-w-sm flex-col items-center rounded-[8px] border border-border bg-card p-8 text-center">
                <PdfAttachmentIcon name={attachment.name} mimeType={attachment.mimeType} className="h-10 w-10 text-primary" />
                <p className="mt-4 max-w-full truncate text-sm font-semibold text-foreground" title={attachment.name}>{attachment.name}</p>
                <p className="mt-1 text-xs text-foreground">{formatAttachmentSize(attachment.size)}</p>
                <p className="mt-5 text-[13px] text-foreground">Preview isn’t available for this file type</p>
                <Button className="mt-5" onClick={() => downloadPdfAttachment(attachment)}><Download />Download</Button>
              </div>
            </div>
          )}
        </>}
      </DialogContent>
    </Dialog>
  );
}
