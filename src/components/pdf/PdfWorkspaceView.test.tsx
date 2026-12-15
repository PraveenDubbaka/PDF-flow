import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PDFDocument } from 'pdf-lib';
import { PdfWorkspace } from './PdfWorkspace';
import { persistPdfEditState, getPdfDocument, getPdfBlobUrl, emptyPdfEditState } from '@/lib/pdfDocuments';
import type { PdfEditState } from '@/lib/pdfDocuments';
import { loadPdfAnnotationDefaults, savePdfAnnotationDefaults, SYSTEM_ANNOTATION_STYLE_DEFAULTS, type PdfAnnotationStyleDefaults } from '@/lib/pdfAnnotationDefaults';
import { normalizeColorToHex } from '@/lib/pdfRichText';
import { FEATURES } from '@/lib/featureFlags';

vi.mock('@/lib/pdfDocuments', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/pdfDocuments')>(),
  persistPdfEditState: vi.fn(), getPdfDocument: vi.fn(), getPdfBlobUrl: vi.fn(),
}));
vi.mock('@/lib/pdfAnnotationDefaults', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/pdfAnnotationDefaults')>(),
  loadPdfAnnotationDefaults: vi.fn(async () => ({ ...SYSTEM_ANNOTATION_STYLE_DEFAULTS })),
  savePdfAnnotationDefaults: vi.fn(async (style: PdfAnnotationStyleDefaults) => style),
  subscribePdfAnnotationDefaults: vi.fn(() => () => {}),
}));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {}, OPS: { setFont: 1 },
  getDocument: () => ({ promise: Promise.resolve({
    numPages: 2,
    getPage: async () => ({
      rotate: 0,
      getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }) => ({
        width: (rotation % 180 ? 792 : 612) * scale,
        height: (rotation % 180 ? 612 : 792) * scale,
      }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
      getTextContent: async () => ({ items: [] }),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
    }),
  }) }),
}));

beforeEach(() => {
  vi.spyOn(FEATURES, 'signatureAnnotation', 'get').mockReturnValue(true);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn().mockReturnValue('blob:letter-test');
    static revokeObjectURL = vi.fn();
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('BroadcastChannel', class { close() {} postMessage() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ setTransform: vi.fn(), clearRect: vi.fn() } as unknown as CanvasRenderingContext2D);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

async function setup(initialEditState?: Partial<PdfEditState>, documentId = 'pdf-test') {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  doc.addPage([612, 792]);
  const bytes = await doc.save();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ arrayBuffer: async () => bytes.slice().buffer }));
  vi.mocked(getPdfDocument).mockResolvedValue({
    id: documentId,
    name: `${documentId}.pdf`,
    current_version: 1,
    edit_state: { ...emptyPdfEditState(), ...initialEditState },
  } as Awaited<ReturnType<typeof getPdfDocument>>);
  vi.mocked(getPdfBlobUrl).mockResolvedValue('blob:test');
  const view = render(<MemoryRouter><TooltipProvider><PdfWorkspace documentId={documentId} /></TooltipProvider></MemoryRouter>);
  await screen.findByText('Page 1 of 2');
  return { ...view, bytes };
}

describe('PDF editor workspace controls', () => {
  it('hides signature creation when disabled but keeps saved signatures rendered, editable and deletable', async () => {
    vi.spyOn(FEATURES, 'signatureAnnotation', 'get').mockReturnValue(false);
    await setup({ annotations: [{ id: 'saved-signature', kind: 'signature', page: 1, x: 10, y: 10, width: 24, height: 12, color: '#111827', signerLabel: 'Prepared by Praveen', signedDate: '2026-11-26' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('button', { name: 'Signature' })).not.toBeInTheDocument();
    const stamp = document.querySelector('[data-annotation-id="saved-signature"]');
    if (!(stamp instanceof HTMLElement)) throw new Error('Saved signature missing');
    expect(stamp).toBeVisible();
    expect(screen.getByText(/p\.1.*Signature — Praveen/)).toBeInTheDocument();
    fireEvent.doubleClick(stamp);
    expect(await screen.findByRole('dialog')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(stamp);
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(document.querySelector('[data-annotation-id="saved-signature"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(document.querySelector('[data-annotation-id="saved-signature"]')).toBeVisible();
  });

  it('opens the full signature creation dialog when enabled', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Signature' }));
    const pageEl = document.querySelector('[data-pdf-page="1"]');
    if (!(pageEl instanceof HTMLElement)) throw new Error('Page missing');
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 612, height: 792, right: 612, bottom: 792, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.click(pageEl, { clientX: 120, clientY: 160 });
    expect(await screen.findByRole('dialog')).toBeVisible();
    for (const name of ['Draw', 'Type', 'Upload']) expect(screen.getByRole('tab', { name })).toBeInTheDocument();
  });

  it('uses red text, green borders and no fill for new annotations without saved colours', async () => {
    vi.mocked(loadPdfAnnotationDefaults).mockResolvedValue({ ...SYSTEM_ANNOTATION_STYLE_DEFAULTS });
    await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const pageEl = document.querySelector('[data-pdf-page="1"]');
    if (!(pageEl instanceof HTMLElement)) throw new Error('Page missing');
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 612, height: 792, right: 612, bottom: 792, x: 0, y: 0, toJSON: () => ({}),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Text box' }));
    fireEvent.click(pageEl, { clientX: 120, clientY: 160 });
    const textbox = await screen.findByRole('textbox', { name: 'Text box content' });
    expect(normalizeColorToHex(textbox.style.color)).toBe('#ef4444');
    const wrapper = textbox.closest('[data-annotation-id]');
    if (!(wrapper instanceof HTMLElement)) throw new Error('Text box missing');
    expect(normalizeColorToHex(wrapper.style.borderColor)).toBe('#22c55e');
    expect(wrapper.style.backgroundColor).toBe('transparent');
    fireEvent.keyDown(textbox, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Rectangle' }));
    fireEvent.click(pageEl, { clientX: 240, clientY: 320 });
    const rectangle = document.querySelector('[data-annotation-id]:not([data-annotation-id="' + wrapper.dataset.annotationId + '"])');
    if (!(rectangle instanceof HTMLElement)) throw new Error('Rectangle missing');
    expect(normalizeColorToHex(rectangle.style.borderColor)).toBe('#22c55e');
    expect(rectangle.style.backgroundColor).toBe('transparent');
    expect(savePdfAnnotationDefaults).not.toHaveBeenCalled();
  });

  it('keeps selected shape border overrides independent of defaults and preserves its saved fill', async () => {
    await setup({ annotations: [{ id: 'shape', kind: 'rectangle', page: 1, x: 10, y: 10, width: 24, height: 8, color: '#ef4444', fillColor: '#facc15', label: 'Shape' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const shape = document.querySelector('[data-annotation-id="shape"]');
    if (!(shape instanceof HTMLElement)) throw new Error('Shape missing');
    fireEvent.click(shape);
    const overrides = screen.getByRole('group', { name: 'Selected annotation colours' });
    expect(within(overrides).getByText('Border', { exact: true })).toBeInTheDocument();
    expect(within(overrides).queryByText('Fill', { exact: true })).not.toBeInTheDocument();
    expect(within(overrides).queryByRole('button', { name: 'No fill' })).not.toBeInTheDocument();
    expect(within(overrides).queryByRole('button', { name: 'Fill colour #ffffff' })).not.toBeInTheDocument();
    fireEvent.click(within(overrides).getByRole('button', { name: 'Colour #22c55e' }));
    expect(normalizeColorToHex(shape.style.borderColor)).toBe('#22c55e');
    expect(normalizeColorToHex(shape.style.backgroundColor)).toBe('#facc15');
    expect(savePdfAnnotationDefaults).not.toHaveBeenCalled();
  });

  it('does not apply a saved fill default to new rectangles or circles', async () => {
    vi.mocked(loadPdfAnnotationDefaults).mockResolvedValue({ textColor: '#ef4444', borderColor: '#22c55e', fillColor: '#ffffff' });
    await setup({ annotations: [{ id: 'saved-circle', kind: 'circle', page: 1, x: 10, y: 10, width: 24, height: 8, color: '#2563eb', fillColor: '#facc15', label: 'Saved circle' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const pageEl = document.querySelector('[data-pdf-page="1"]');
    if (!(pageEl instanceof HTMLElement)) throw new Error('Page missing');
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 612, height: 792, right: 612, bottom: 792, x: 0, y: 0, toJSON: () => ({}) });

    fireEvent.click(screen.getByRole('button', { name: 'Rectangle' }));
    fireEvent.click(pageEl, { clientX: 120, clientY: 160 });
    fireEvent.click(screen.getByRole('button', { name: 'Circle' }));
    fireEvent.click(pageEl, { clientX: 240, clientY: 320 });

    await waitFor(() => {
      const annotations = vi.mocked(persistPdfEditState).mock.calls.at(-1)?.[1].annotations;
      expect(annotations?.filter((item) => item.id !== 'saved-circle')).toHaveLength(2);
    });
    const annotations = vi.mocked(persistPdfEditState).mock.calls.at(-1)?.[1].annotations ?? [];
    expect(annotations.find((item) => item.kind === 'rectangle')).not.toHaveProperty('fillColor');
    expect(annotations.find((item) => item.kind === 'circle' && item.id !== 'saved-circle')).not.toHaveProperty('fillColor');
    expect(annotations.find((item) => item.id === 'saved-circle')?.fillColor).toBe('#facc15');
    const savedCircle = document.querySelector('[data-annotation-id="saved-circle"]');
    if (!(savedCircle instanceof HTMLElement)) throw new Error('Saved circle missing');
    expect(normalizeColorToHex(savedCircle.style.backgroundColor)).toBe('#facc15');
  });

  it('shows only the default colour rows that apply to the active annotation tool', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const defaults = screen.getByRole('region', { name: 'Default colours' });
    const expectRows = (visible: string[], hidden: string[]) => {
      for (const label of visible) expect(within(defaults).getByText(label, { exact: true })).toBeInTheDocument();
      for (const label of hidden) expect(within(defaults).queryByText(label, { exact: true })).not.toBeInTheDocument();
    };

    expectRows(['Text colour', 'Border', 'Fill'], ['Colour']);
    expect(within(defaults).getByRole('button', { name: 'Default border No border' })).toBeInTheDocument();

    for (const tool of ['Text box', 'Callout']) {
      fireEvent.click(screen.getByRole('button', { name: tool }));
      expectRows(['Text colour', 'Border', 'Fill'], ['Colour']);
      expect(within(defaults).getByRole('button', { name: 'Default border No border' })).toBeInTheDocument();
    }

    for (const tool of ['Rectangle', 'Circle', 'Arrow', 'Draw']) {
      fireEvent.click(screen.getByRole('button', { name: tool }));
      expectRows(['Border'], ['Text colour', 'Fill', 'Colour']);
      expect(within(defaults).queryByRole('button', { name: 'Default border No border' })).not.toBeInTheDocument();
      expect(within(defaults).getByRole('button', { name: 'Default border colour #22c55e' })).toHaveAttribute('aria-pressed', 'true');
    }

    for (const tool of ['Highlight', 'Underline', 'Strikeout', 'Squiggly']) {
      fireEvent.click(screen.getByRole('button', { name: tool }));
      expectRows(['Colour'], ['Text colour', 'Border', 'Fill']);
      expect(within(defaults).queryByRole('button', { name: 'Default border No border' })).not.toBeInTheDocument();
      expect(within(defaults).getByRole('button', { name: 'Default border colour #22c55e' })).toHaveAttribute('aria-pressed', 'true');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));
    fireEvent.click(within(defaults).getByRole('button', { name: 'Default border colour #2563eb' }));
    expect(savePdfAnnotationDefaults).toHaveBeenLastCalledWith(expect.objectContaining({ borderColor: '#2563eb' }));

    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    expectRows(['Text colour', 'Border', 'Fill'], ['Colour']);
    expect(within(defaults).getByRole('button', { name: 'Default border No border' })).toBeInTheDocument();
  });

  it('omits Fit, Rotate view, and Print while keeping Download, Zoom, and centred edit-mode Undo/Redo', async () => {
    await setup();
    // View mode: Download present, Print / Fit / Rotate view absent
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Fit/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rotate (view|left|right)/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Undo and redo' })).not.toBeInTheDocument();

    // Zoom stays clamped between 50% and 200%, and Ctrl+0 / R do nothing
    expect(screen.getByText('100%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('110%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByText('100%')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: '0', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'r' });
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(document.querySelector('[data-view-rotation]')).toBeNull();

    // Edit mode: Undo/Redo centred in page bar, still no Print / Fit / Rotate view
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Fit/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rotate (view|left|right)/i })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Undo and redo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
    expect(persistPdfEditState).not.toHaveBeenCalled();
  });

  it('consolidates Link tools into one rail button, keeps Signature present, and renders all link kinds in one list', async () => {
    const existingLinks: PdfEditState['annotations'] = [
      { id: 'l-web', kind: 'link', page: 1, x: 10, y: 10, width: 4, height: 4, color: '#1C63A6', label: 'https://countable.co', value: 'https://countable.co' },
      { id: 'l-doc', kind: 'link', page: 1, x: 10, y: 20, width: 4, height: 4, color: '#1C63A6', label: 'AR Aging Summary 2025.pdf', value: 'AR Aging Summary 2025.pdf', engagementLink: { targetId: 'ls-doc-b-1', route: 'procedure/aud-wp-b', reference: '', name: 'AR Aging Summary 2025.pdf', kind: 'document', documentId: 'ls-doc-b-1' } },
      { id: 'l-file', kind: 'link', page: 1, x: 10, y: 25, width: 4, height: 4, color: '#1C63A6', label: 'Evidence.pdf', value: 'Evidence.pdf', attachment: { name: 'Evidence.pdf', size: 2048, mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,JVBERi0=' } },
      { id: 'l-eng', kind: 'link', page: 1, x: 10, y: 30, width: 4, height: 4, color: '#1C63A6', label: 'AL1.1 Engagement Letter', value: 'AL1.1 Engagement Letter', engagementLink: { targetId: 'aud-el', route: 'checklist/aud-el', reference: 'AL1.1', name: 'Engagement Letter' } },
      { id: 'l-ls', kind: 'trial-balance', page: 1, x: 10, y: 40, width: 4, height: 4, color: '#2563eb', label: 'B · Accounts Receivable (A/R) · PY1', value: 'B · Accounts Receivable (A/R) · PY1', engagementLink: { targetId: 'aud-wp-b', route: 'procedure/aud-wp-b', reference: 'B', name: 'Accounts Receivable (A/R)', lineId: '1100', column: 'PY1' } },
      { id: 'l-tb', kind: 'trial-balance', page: 1, x: 10, y: 50, width: 4, height: 4, color: '#2563eb', label: '1010 Cash & Bank · PY1', value: '1010 Cash & Bank · PY1', trialBalanceLink: { accountNo: '1010', description: 'Cash & Bank', column: 'PY1' } },
    ];
    await setup({ annotations: existingLinks });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    // Signature tool is kept in Annotations
    expect(screen.getByRole('button', { name: 'Signature' })).toBeInTheDocument();

    // Only one "Link" rail button exists; Hyperlinks & Trial balance rail buttons are removed
    expect(screen.getByRole('button', { name: 'Link' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hyperlinks' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Trial balance' })).not.toBeInTheDocument();

    // Combined links panel shows all 6 link types with their type icons
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(screen.getByLabelText('Web URL link')).toBeInTheDocument();
    expect(screen.getByLabelText('Document link')).toBeInTheDocument();
    expect(screen.getByLabelText('File attachment')).toBeInTheDocument();
    expect(screen.getByLabelText('Engagement link')).toBeInTheDocument();
    expect(screen.getByLabelText('Lead sheet link')).toBeInTheDocument();
    expect(screen.getByLabelText('Trial balance link')).toBeInTheDocument();

    // Placement bar shows "To place a link, click on the page." + Cancel
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    expect(screen.getByText('To place a link, click on the page.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('To place a link, click on the page.')).not.toBeInTheDocument();
  });

  it('places and saves a file attachment, supports undo/redo, and opens its preview without navigation', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    const pageEl = document.querySelector('[data-pdf-page="1"]');
    if (!(pageEl instanceof HTMLElement)) throw new Error('Page missing');
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 612, height: 792, right: 612, bottom: 792, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.click(pageEl, { clientX: 120, clientY: 160 });
    fireEvent.click(await screen.findByRole('combobox', { name: 'Link type' }));
    fireEvent.click(screen.getByRole('option', { name: 'File attachment' }));
    fireEvent.change(screen.getByLabelText('Attachment file'), { target: { files: [new File(['png'], 'photo.png', { type: 'image/png' })] } });
    const addAttachment = screen.getByRole('button', { name: 'Add attachment' });
    await waitFor(() => expect(addAttachment).toBeEnabled());
    fireEvent.click(addAttachment);

    const placed = document.querySelector('[data-annotation-id]');
    if (!(placed instanceof HTMLElement)) throw new Error('Attachment link missing');
    expect(placed).toHaveTextContent('photo.png');
    expect(placed).toHaveAttribute('title', 'photo.png · 3 B');
    expect(screen.getByLabelText('File attachment')).toBeInTheDocument();
    await waitFor(() => expect(persistPdfEditState).toHaveBeenCalled());
    const savedState = vi.mocked(persistPdfEditState).mock.calls.at(-1)?.[1];
    expect(savedState?.annotations[0]?.attachment).toEqual(expect.objectContaining({ name: 'photo.png', size: 3, dataUrl: expect.stringMatching(/^data:image\/png;base64,/) }));

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(document.querySelector('[data-annotation-id]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    const restored = document.querySelector('[data-annotation-id]');
    if (!(restored instanceof HTMLElement)) throw new Error('Restored attachment missing');
    fireEvent.click(restored);
    expect(await screen.findByTestId('attachment-preview-modal')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'photo.png' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close attachment preview' }));
    expect(screen.queryByTestId('attachment-preview-modal')).not.toBeInTheDocument();
  });

  it('persists per-user default annotation style across documents and applies only to new annotations', async () => {
    let savedDefaults: PdfAnnotationStyleDefaults = { ...SYSTEM_ANNOTATION_STYLE_DEFAULTS };
    vi.mocked(loadPdfAnnotationDefaults).mockImplementation(async () => ({ ...savedDefaults }));
    vi.mocked(savePdfAnnotationDefaults).mockImplementation(async (next) => {
      savedDefaults = { ...next };
      return savedDefaults;
    });

    const existingBox: PdfEditState['annotations'][number] = {
      id: 'existing-box',
      kind: 'text',
      page: 1,
      x: 10,
      y: 10,
      width: 24,
      height: 8,
      color: '#ef4444',
      fillColor: undefined,
      textColor: '#111827',
      label: 'Existing note',
    };

    const firstDoc = await setup({ annotations: [existingBox] }, 'pdf-doc-1');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    // Update default colours to green text, green border, white fill
    fireEvent.click(screen.getByRole('button', { name: 'Default text colour #22c55e' }));
    fireEvent.click(screen.getByRole('button', { name: 'Default border colour #22c55e' }));
    fireEvent.click(screen.getByRole('button', { name: 'Default fill #ffffff' }));

    expect(savedDefaults).toEqual({ textColor: '#22c55e', borderColor: '#22c55e', fillColor: '#ffffff' });

    // Existing annotation must remain unchanged (still red border, transparent background)
    const existingEl = document.querySelector('[data-annotation-id="existing-box"]') as HTMLElement;
    expect(normalizeColorToHex(existingEl.style.borderColor)).toBe('#ef4444');
    expect(existingEl.style.backgroundColor).toBe('transparent');

    // Unmount doc 1 and open doc 2 -> defaults reload and apply to new text box from character 1
    firstDoc.unmount();
    await setup({ annotations: [] }, 'pdf-doc-2');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Default text colour #22c55e' })).toHaveAttribute('aria-pressed', 'true');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Text box' }));
    const pageEl = document.querySelector('[data-pdf-page="1"]') as HTMLElement;
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 612, height: 792, right: 612, bottom: 792, x: 0, y: 0, toJSON: () => ({}),
    });
    fireEvent.click(pageEl, { clientX: 120, clientY: 160 });

    const textbox = await screen.findByRole('textbox', { name: 'Text box content' });
    expect(normalizeColorToHex(textbox.style.color)).toBe('#22c55e');
    const newBoxWrapper = textbox.closest('[data-annotation-id]') as HTMLElement;
    expect(normalizeColorToHex(newBoxWrapper.style.borderColor)).toBe('#22c55e');
    expect(normalizeColorToHex(newBoxWrapper.style.backgroundColor)).toBe('#ffffff');

    // Select the green/white box and click "Set as my default"
    fireEvent.keyDown(textbox, { key: 'Escape' });
    fireEvent.click(newBoxWrapper);
    const setAsDefaultBtn = await screen.findByRole('button', { name: 'Set as my default' });
    fireEvent.click(setAsDefaultBtn);
    expect(savedDefaults).toEqual({ textColor: '#22c55e', borderColor: '#22c55e', fillColor: '#ffffff' });
  }, 15000);
});