import { useCallback, useEffect, useRef } from 'react';
import { MessageSquareText } from 'lucide-react';
import type { PdfAnnotation } from '@/lib/pdfDocuments';
import { extractPlainText, sanitizeRichText } from '@/lib/pdfRichText';
import { cleanTypedZeroWidthSpaces } from '@/lib/pdfRichTextEditing';
import { AUTO_FIT_CHROME_X, computeAutoFitSize, type AutoFitSize } from '@/lib/pdfAutoFit';
import { PdfTextFormatToolbar } from './PdfTextFormatToolbar';

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
}

export function PdfRichTextBox({
  annotation,
  editing,
  canEdit,
  colors,
  currentHeightPct,
  onCommit,
  onFillColor,
  onBorderColor,
  onAutoGrowHeight,
  onAutoFit,
  onClose,
}: {
  annotation: PdfAnnotation;
  editing: boolean;
  canEdit: boolean;
  colors: string[];
  currentHeightPct?: number;
  onCommit: (changes: { richText: string; label: string; height?: number; width?: number }) => void;
  onFillColor: (color: string | undefined) => void;
  onBorderColor?: (color: string | null) => void;
  onAutoGrowHeight?: (heightPct: number) => void;
  /** Called while typing in an auto-fit box with the width and height (page %) that fit the text. */
  onAutoFit?: (size: AutoFitSize) => void;
  onClose: () => void;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const latestHtml = useRef<string>(annotation.richText ?? '');
  const autoHeightRef = useRef<number | null>(null);
  const committedRef = useRef(false);
  const measureRef = useRef<HTMLDivElement>(null);
  const autoFitRef = useRef<AutoFitSize | null>(null);
  const autoFit = !!annotation.autoFit && !!onAutoFit;

  const measureAutoFit = useCallback(() => {
    if (!editing || !autoFit || !onAutoFit) return;
    const editor = editorRef.current;
    const measurer = measureRef.current;
    if (!editor || !measurer) return;
    const page = editor.closest('[data-pdf-page]')?.getBoundingClientRect();
    if (!page || page.width <= 0 || page.height <= 0) return;
    const maxContentPx = Math.max(0, ((100 - annotation.x) / 100) * page.width - AUTO_FIT_CHROME_X);
    measurer.style.maxWidth = `${maxContentPx}px`;
    // A zero-width space keeps one line of height while the box is empty.
    measurer.innerHTML = editor.innerHTML.trim() ? editor.innerHTML : '&#8203;';
    const next = computeAutoFitSize(
      { width: measurer.offsetWidth, height: measurer.offsetHeight },
      { width: page.width, height: page.height },
      { x: annotation.x, y: annotation.y },
    );
    const prev = autoFitRef.current;
    if (prev && Math.abs(prev.width - next.width) < 0.01 && Math.abs(prev.height - next.height) < 0.01) return;
    autoFitRef.current = next;
    onAutoFit(next);
  }, [annotation.x, annotation.y, autoFit, editing, onAutoFit]);

  const measureAutoGrow = useCallback(() => {
    if (!editing || autoFit || annotation.fixedHeight || !onAutoGrowHeight) return;
    const editor = editorRef.current;
    if (!editor) return;
    const page = editor.closest('[data-pdf-page]')?.getBoundingClientRect();
    if (!page || page.height <= 0) return;
    // Account for vertical padding (8px) + border (4px) around the editable content.
    const neededPx = editor.scrollHeight + 12;
    const currentPct = currentHeightPct ?? autoHeightRef.current ?? annotation.height;
    const currentPx = (currentPct / 100) * page.height;
    if (neededPx > currentPx + 1) {
      const nextPct = Math.min(100 - annotation.y, (neededPx / page.height) * 100);
      autoHeightRef.current = nextPct;
      onAutoGrowHeight(nextPct);
    }
  }, [annotation.fixedHeight, annotation.height, annotation.y, autoFit, currentHeightPct, editing, onAutoGrowHeight]);

  const measure = useCallback(() => {
    if (autoFit) measureAutoFit();
    else measureAutoGrow();
  }, [autoFit, measureAutoFit, measureAutoGrow]);

  useEffect(() => {
    if (!editing || !editorRef.current) return;
    committedRef.current = false;
    autoHeightRef.current = null;
    autoFitRef.current = null;
    const initial = annotation.richText ? sanitizeRichText(annotation.richText) : escapeHtml(annotation.label ?? '');
    editorRef.current.innerHTML = initial;
    latestHtml.current = initial;
    editorRef.current.focus();
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(editorRef.current);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }, [editing, annotation.id]);

  useEffect(() => {
    if (!editing) return;
    const frame = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(frame);
  }, [annotation.width, editing, measure]);

  const commit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    const raw = editorRef.current ? editorRef.current.innerHTML : latestHtml.current;
    const sanitized = sanitizeRichText(raw);
    const plain = extractPlainText(sanitized);
    const fitted = autoFit ? autoFitRef.current : null;
    const nextHeight = fitted
      ? (Math.abs(fitted.height - annotation.height) > 0.01 ? fitted.height : undefined)
      : autoHeightRef.current && autoHeightRef.current > annotation.height + 0.05
        ? autoHeightRef.current
        : undefined;
    const nextWidth = fitted && Math.abs(fitted.width - annotation.width) > 0.01 ? fitted.width : undefined;
    autoHeightRef.current = null;
    autoFitRef.current = null;
    if (sanitized !== (annotation.richText ?? '') || plain !== (annotation.label ?? '') || nextHeight !== undefined || nextWidth !== undefined) {
      onCommit({
        richText: sanitized,
        label: plain,
        ...(nextHeight !== undefined ? { height: nextHeight } : {}),
        ...(nextWidth !== undefined ? { width: nextWidth } : {}),
      });
    }
  };

  useEffect(() => {
    if (!editing) return;
    const onOutsidePointer = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(`[data-annotation-id="${annotation.id}"]`) || target.closest('[data-pdf-text-toolbar]')) return;
      commit();
      onClose();
    };
    window.addEventListener('mousedown', onOutsidePointer, true);
    return () => window.removeEventListener('mousedown', onOutsidePointer, true);
  });

  const toolbarBelow = annotation.y < 10;
  const toolbarRight = annotation.x > 55;
  const safeHtml = annotation.richText ? sanitizeRichText(annotation.richText) : '';
  const baseTextStyle = annotation.textColor ? { color: annotation.textColor } : undefined;

  return (
    <div className="relative flex h-full w-full items-start gap-1 px-1.5 py-1 text-xs text-foreground">
      {editing && (
        <div className={`absolute z-50 ${toolbarRight ? 'right-0' : 'left-0'} ${toolbarBelow ? 'top-full mt-1.5' : 'bottom-full mb-1.5'}`}>
          <PdfTextFormatToolbar
            editorRef={editorRef}
            colors={colors}
            fillColor={annotation.fillColor}
            borderColor={annotation.color}
            noBorder={annotation.noBorder}
            defaultTextColor={annotation.textColor}
            onFillColor={onFillColor}
            onBorderColor={onBorderColor}
            onFormatChange={() => {
              if (editorRef.current) latestHtml.current = editorRef.current.innerHTML;
              measure();
            }}
          />
        </div>
      )}
      {editing && autoFit && (
        <div
          ref={measureRef}
          aria-hidden
          data-auto-fit-measure
          className="pointer-events-none invisible absolute left-0 top-0 w-max whitespace-pre-wrap break-words leading-snug"
          style={baseTextStyle}
        />
      )}
      {annotation.kind === 'callout' && <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0" style={{ color: annotation.color }} />}
      {editing ? (
        <div
          ref={editorRef}
          role="textbox"
          aria-label={annotation.kind === 'callout' ? 'Callout text' : 'Text box content'}
          aria-multiline="true"
          contentEditable
          suppressContentEditableWarning
          style={baseTextStyle}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onInput={(event) => {
            cleanTypedZeroWidthSpaces(event.currentTarget);
            latestHtml.current = event.currentTarget.innerHTML;
            measure();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Escape') {
              event.preventDefault();
              commit();
              onClose();
            }
          }}
          className="h-full min-h-[12px] w-full min-w-0 cursor-text select-text overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words leading-snug outline-none"
        />
      ) : safeHtml ? (
        <div data-rich-text-content style={baseTextStyle} className="h-full w-full overflow-hidden whitespace-pre-wrap break-words leading-snug" dangerouslySetInnerHTML={{ __html: safeHtml }} />
      ) : annotation.label ? (
        <span data-rich-text-content style={baseTextStyle} className="h-full w-full overflow-hidden whitespace-pre-wrap break-words leading-snug">{annotation.label}</span>
      ) : canEdit ? (
        <span style={baseTextStyle} className="italic opacity-60">Double-click to edit</span>
      ) : null}
    </div>
  );
}