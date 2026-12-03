import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist';
import { AttachmentPreviewModal } from './AttachmentPreviewModal';
import type { PdfAttachment } from '@/lib/pdfAttachments';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: vi.fn() }));

const stubPdf = {
  numPages: 2,
  getPage: vi.fn(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  })),
};

beforeEach(() => {
  vi.mocked(pdfjs.getDocument).mockReturnValue({
    promise: Promise.resolve(stubPdf),
    destroy: vi.fn().mockResolvedValue(undefined),
  } as unknown as ReturnType<typeof pdfjs.getDocument>);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn().mockReturnValue('blob:attachment-test');
    static revokeObjectURL = vi.fn();
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const pdfAttachment: PdfAttachment = {
  name: 'Signed evidence.pdf',
  size: 2048,
  mimeType: 'application/pdf',
  dataUrl: 'data:application/pdf;base64,JVBERi0=',
};

function renderPreview(attachment: PdfAttachment) {
  const onClose = vi.fn();
  render(<AttachmentPreviewModal attachment={attachment} onClose={onClose} />);
  return onClose;
}

describe('AttachmentPreviewModal', () => {
  it('renders every PDF page and downloads only when Download is clicked', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPreview(pdfAttachment);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Signed evidence.pdf')).toBeInTheDocument();
    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: 'Signed evidence.pdf page 1' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Signed evidence.pdf page 2' })).toBeInTheDocument();
    expect(click).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('fits an image inside the modal without navigating or auto-downloading', () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPreview({ name: 'scan.png', size: 1536, mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    const image = screen.getByRole('img', { name: 'scan.png' });
    expect(image).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    expect(image.className).toContain('max-h-full');
    expect(click).not.toHaveBeenCalled();
  });

  it('shows the fallback file card and primary Download action for non-previewable types', () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPreview({ name: 'Lead schedule.docx', size: 5120, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dataUrl: 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,ZG9j' });
    expect(screen.getAllByText('Lead schedule.docx')).toHaveLength(2);
    expect(screen.getByText('Preview isn’t available for this file type')).toBeInTheDocument();
    const downloads = screen.getAllByRole('button', { name: 'Download' });
    expect(downloads).toHaveLength(2);
    expect(click).not.toHaveBeenCalled();
    fireEvent.click(downloads[1]);
    expect(click).toHaveBeenCalledTimes(1);
  });
});
