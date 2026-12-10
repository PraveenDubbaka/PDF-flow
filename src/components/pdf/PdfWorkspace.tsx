import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './pdf-panel-reflow.css';
import './pdf-page-bar.css';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ban, BookOpen, Bookmark, Calculator, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Circle, ClipboardCheck,
  Copy, Crosshair, Download, ExternalLink, FileText, Globe, Highlighter, Image, Landmark, Link2, Loader2, LockKeyhole,
  History, MessageSquare, MousePointer2, Paperclip, Pen, Pencil, Plus, Redo2, RotateCcw, RotateCw, Save, ScanText, Search, ShieldCheck, Signature, Sparkles, Square,
  Strikethrough, TextCursorInput, Trash2, Underline, Undo2, X, ZoomIn, ZoomOut, Check, ArrowUpRight, PencilLine, MessageSquareText,
} from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import { PDFDocument, degrees, rgb, StandardFonts, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from 'pdf-lib';
import { exportPdfBytes } from '@/lib/pdfExport';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { LukaIcon } from '@/components/LukaIcon';
import { cn } from '@/lib/utils';
import { FEATURES } from '@/lib/featureFlags';
import {
  emptyPdfEditState, deletePdfDocument, getEditStateWatermarks, getPdfBlobUrl, getPdfDocument, PdfAnnotation, PdfAnnotationKind, PdfCalculation, PdfCalcSource, PdfDocumentProperties,
  PdfDocumentRecord, PdfEditState, PdfHistoryEntry, PdfWatermark, persistPdfEditState, resolveCalcLabel, savePdfVersion,
} from '@/lib/pdfDocuments';
import { type TrialBalanceAccount } from '@/data/trialBalanceAccounts';
import { type TrialBalanceColumn, selectTrialBalanceAmount, trialBalanceLinkLabel, resolveTrialBalanceLink, trialBalanceLinkTooltip, documentReturnPath } from '@/lib/pdfTrialBalance';
import { PdfCommentNote, MentionText } from '@/components/pdf/PdfCommentNote';
import { CalculationPreview } from '@/components/pdf/CalculationPreview';
import { ResizableCalculationStamp } from '@/components/pdf/ResizableCalculationStamp';
import { PdfRichTextBox } from '@/components/pdf/PdfRichTextBox';
import { ResizableRedactionBox } from '@/components/pdf/ResizableRedactionBox';
import { ResizableTextBoxHandles } from '@/components/pdf/ResizableTextBoxHandles';
import { drawRichTextBoxToPdf } from '@/lib/pdfRichTextExport';
import { PdfSignatureDialog } from '@/components/pdf/PdfSignatureDialog';
import { ResizableSignatureStamp } from '@/components/pdf/PdfSignatureStamp';
import { buildSignatureAnnotationFields, formatSignatureCaption, formatSignatureListTitle, type SignatureDraft } from '@/lib/pdfSignature';
import { drawSignatureStampToPdf } from '@/lib/pdfSignatureExport';
import { applyUndoSnapshot, captureUndoSnapshot, emptyUndoStack, popRedo, popUndo, pushUndo, type PdfUndoSnapshot, type UndoStack } from '@/lib/pdfUndo';
import { currentMentionUser, initialsOf } from '@/data/mentionUsers';
import { toast } from 'sonner';
import { PdfAutoSave, PdfSaveStatus, requiresManualPdfSave } from '@/lib/pdfAutoSave';
import { PdfAddLinkDialog } from '@/components/pdf/PdfAddLinkDialog';
import { PdfDefaultStyleSection } from '@/components/pdf/PdfDefaultStyleSection';
import {
  extractAnnotationStyle,
  loadPdfAnnotationDefaults,
  savePdfAnnotationDefaults,
  subscribePdfAnnotationDefaults,
  SYSTEM_ANNOTATION_STYLE_DEFAULTS,
  type PdfAnnotationStyleDefaults,
} from '@/lib/pdfAnnotationDefaults';
import { PdfEditSplitButton } from '@/components/pdf/PdfEditSplitButton';
import { AttachmentPreviewModal } from '@/components/pdf/AttachmentPreviewModal';
import { attachmentTooltip, type PdfAttachment } from '@/lib/pdfAttachments';
import { engagementLinkTooltip, engagementTargetPath, inferPdfLinkType, type PdfEngagementLink, type PdfLinkType } from '@/lib/pdfEngagementLinks';
import {
  applyWatermarkToPages,
  drawPageWatermarkToPdf,
  formatWatermarkRangeInput,
  formatWatermarkScopeLabel,
  getWatermarkForPage,
  parseWatermarkPageRange,
  removeWatermarkById,
  updateWatermarkOnPages,
  type WatermarkScopeMode,
} from '@/lib/pdfWatermarks';
import { useTrialBalanceAccounts } from '@/lib/trialBalanceSource';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ToolId = 'pages' | 'search' | 'images' | 'annotations' | 'links' | 'comments' | 'redact' | 'security' | 'details' | 'ocr' | 'calculations' | 'luka';
type TextItemLike = { str: string; width: number; height: number; transform: number[] };
type SearchMatch = { id: string; page: number; snippet: string; x: number; y: number; width: number; height: number };
const makeHistory = (entry: { kind: PdfHistoryEntry['kind']; title: string; page?: number; color?: string; targetId?: string }): PdfHistoryEntry => ({
  id: crypto.randomUUID(),
  kind: entry.kind,
  title: entry.title,
  page: entry.page ?? 0,
  author: currentMentionUser.name,
  createdAt: new Date().toISOString(),
  color: entry.color ?? '#1C63A6',
  targetId: entry.targetId,
});
const withHistory = (state: PdfEditState, entry: Parameters<typeof makeHistory>[0]): PdfEditState => ({
  ...state,
  history: [...(state.history ?? []), makeHistory(entry)],
});

const TOOLS: { id: ToolId; label: string; icon: React.ElementType }[] = [
  { id: 'annotations', label: 'Annotations', icon: Pencil },
  { id: 'links', label: 'Link', icon: Link2 },
  { id: 'calculations', label: 'Calculator', icon: Calculator },
  { id: 'pages', label: 'Pages', icon: BookOpen },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'images', label: 'Images', icon: Image },
  { id: 'comments', label: 'Comments', icon: MessageSquare },
  { id: 'redact', label: 'Redact and watermark', icon: ShieldCheck },
  { id: 'security', label: 'Security and optimize', icon: LockKeyhole },
  { id: 'details', label: 'Bookmarks and properties', icon: Bookmark },
  { id: 'ocr', label: 'Make searchable', icon: ScanText },
  { id: 'luka', label: 'Ask Luka', icon: Sparkles },
];

function SquigglyIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M5 4h14M12 4v11M7 15h10M3 20q2-4 4 0t4 0t4 0t4 0" /></svg>;
}
function TextBoxIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M7 7h10M12 7v10M9 17h6" /></svg>;
}
function ToolsPanelIcon() {
  return <svg fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.25 7c0-.69-.56-1.25-1.25-1.25H9.75v12.5H19c.69 0 1.25-.56 1.25-1.25zM3.75 17c0 .69.56 1.25 1.25 1.25h3.25V5.75H5c-.69 0-1.25.56-1.25 1.25zm18 0A2.75 2.75 0 0 1 19 19.75H5A2.75 2.75 0 0 1 2.25 17V7A2.75 2.75 0 0 1 5 4.25h14A2.75 2.75 0 0 1 21.75 7z" /></svg>;
}
const ANNOTATION_TOOLS: { kind: PdfAnnotationKind | 'select'; label: string; icon: React.ElementType }[] = [
  { kind: 'select', label: 'Select', icon: MousePointer2 },
  { kind: 'highlight', label: 'Highlight', icon: Highlighter },
  { kind: 'underline', label: 'Underline', icon: Underline },
  { kind: 'strikeout', label: 'Strikeout', icon: Strikethrough },
  { kind: 'squiggly', label: 'Squiggly', icon: SquigglyIcon },
  { kind: 'text', label: 'Text box', icon: TextBoxIcon },
  { kind: 'freehand', label: 'Draw', icon: PencilLine },
  { kind: 'rectangle', label: 'Rectangle', icon: Square },
  { kind: 'circle', label: 'Circle', icon: Circle },
  { kind: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { kind: 'callout', label: 'Callout', icon: MessageSquareText },
  { kind: 'signature', label: 'Signature', icon: Signature },
];

const COLORS = ['#ef4444', '#facc15', '#22c55e', '#2563eb', '#111827'];

const hexToRgb = (hex: string) => {
  const value = hex.replace('#', '');
  const int = parseInt(value.length === 3 ? value.split('').map((c) => c + c).join('') : value, 16);
  return rgb(((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255);
};

type CalcOperator = '+' | '-' | '×' | '÷';
type CalcRow = { value: string; operator: CalcOperator; comment: string; source?: PdfCalcSource | null; visible?: boolean };
const OP_LABEL: Record<CalcOperator, string> = { '+': '+', '-': '−', '×': '×', '÷': '÷' };
const KEY_TO_OP: Record<string, CalcOperator> = { '+': '+', '-': '-', '*': '×', '/': '÷', 'x': '×' };
const emptyCalcRow = (): CalcRow => ({ value: '', operator: '+', comment: '' });

export function formatAmount(value: number) {
  const abs = Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return value < 0 ? `(${abs})` : abs;
}

export function parseAmount(raw: string): number | null {
  let text = raw.trim().replace(/[$\s€£]/g, '');
  if (!text || !/\d/.test(text)) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1); }
  if (text.startsWith('-') || text.startsWith('−')) { negative = !negative; text = text.slice(1); }
  text = text.replace(/,/g, '');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? (negative ? -value : value) : null;
}

function formattedNumberEntry(input: HTMLInputElement) {
  const raw = input.value;
  const caret = (raw.slice(0, input.selectionStart ?? raw.length).match(/[^,]/g) ?? []).length;
  const ungrouped = raw.replace(/,/g, '');
  const formatted = /^[-−(]?\d*(?:\.\d*)?\)?$/.test(ungrouped)
    ? ungrouped.replace(/\d+/, (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
    : raw;
  requestAnimationFrame(() => {
    if (window.document.activeElement !== input) return;
    let position = 0;
    let characters = 0;
    while (position < formatted.length && characters < caret) {
      if (formatted[position] !== ',') characters += 1;
      position += 1;
    }
    input.setSelectionRange(position, position);
  });
  return formatted;
}

function isCalculationAnnotation(annotation: PdfAnnotation, calculations?: PdfCalculation[]) {
  return annotation.kind === 'calculation' || (annotation.kind === 'text' && (
    calculations?.some((calculation) => calculation.id === annotation.id) ||
    (/^Calculation\s*:/i.test(annotation.label ?? annotation.value ?? '') && parseAmount((annotation.label ?? annotation.value ?? '').split(':').slice(1).join(':')) !== null)
  ));
}

// Older result-only annotations may have only a "Name: number" label.
function resolveCalculation(annotation: PdfAnnotation, calculations?: PdfCalculation[]): PdfCalculation {
  const saved = calculations?.find((item) => item.id === annotation.id);
  if (saved) return saved;
  const label = annotation.label ?? annotation.value ?? '';
  const separator = label.lastIndexOf(':');
  const amount = separator >= 0 ? label.slice(separator + 1) : label;
  return { id: annotation.id, page: annotation.page, title: separator >= 0 ? label.slice(0, separator).trim() : '', result: parseAmount(amount) ?? parseAmount(annotation.value ?? '') ?? 0, values: [], color: annotation.color, style: 'result' };
}

function CalcStamp({ title, rows, result, color, style, tie, compare, resultLabel, differenceLabel, showResult = true, showCompare = false, showDifference = false, includeCompare = true, includeDifference = true, onToggle }: {
  title?: string;
  rows: { operator: CalcOperator; label: string; value: number; visible?: boolean }[];
  result: number;
  color: string;
  style: 'full' | 'result';
  tie?: { ties: boolean; difference: number } | null;
  compare?: { label: string; value: number } | null;
  resultLabel?: string;
  differenceLabel?: string;
  showResult?: boolean;
  showCompare?: boolean;
  showDifference?: boolean;
  includeCompare?: boolean;
  includeDifference?: boolean;
  onToggle?: (line: number | 'result' | 'compare' | 'difference', checked: boolean) => void;
}) {
  const showTitle = !!title && title.trim() !== '' && title !== 'Calculation';
  const resolvedResultLabel = resolveCalcLabel(resultLabel, 'Result');
  const resolvedDiffLabel = resolveCalcLabel(differenceLabel, 'Difference');
  const checkbox = (line: number | 'result' | 'compare' | 'difference', checked: boolean, label: string) => onToggle ? <span className="absolute left-0 top-1/2 flex h-3 w-3 -translate-y-1/2 items-center"><Checkbox className="h-3 w-3 shrink-0" aria-label={`Include ${label} in stamp`} checked={checked} onCheckedChange={(value) => onToggle(line, value === true)} /></span> : null;
  return (
    <div data-calc-stamp className="inline-grid w-max min-w-[120px] grid-cols-[fit-content(240px)_minmax(max-content,1fr)] gap-x-[12px] rounded-[4px] border bg-card px-2 py-1.5 text-[10px] font-normal leading-snug text-foreground" style={{ borderColor: color }}>
      {showTitle && <span className="col-span-2 max-w-[240px] whitespace-normal [overflow-wrap:anywhere] text-[11px] font-semibold" style={{ color }}>{title}</span>}
      {style === 'full' && rows.map((row, index) => (row.visible !== false || onToggle) && (
        <span key={index} className={cn('col-span-2 grid grid-cols-[subgrid] items-baseline', row.visible === false && 'opacity-50')}>
          <span className={cn("relative block max-w-[240px] whitespace-normal [overflow-wrap:anywhere]", onToggle && "pl-4")}>{checkbox(index, row.visible !== false, row.label || `line ${index + 1}`)}<span>{index > 0 && <span className="mr-1 font-semibold">{OP_LABEL[row.operator]}</span>}{row.label || '\u00a0'}</span></span>
          <span className="shrink-0 whitespace-nowrap text-right tabular-nums">{formatAmount(row.value)}</span>
        </span>
      ))}
      {(showResult || onToggle) && <span className={cn('col-span-2 grid grid-cols-[subgrid] items-baseline font-semibold', style === 'full' && 'mt-0.5 border-t border-border pt-0.5', !showResult && 'opacity-50')}>
        <span className={cn("relative block max-w-[240px] whitespace-normal [overflow-wrap:anywhere]", onToggle && "pl-4")}>{checkbox('result', showResult, 'result')}{resolvedResultLabel}</span><span className="shrink-0 whitespace-nowrap text-right tabular-nums">{formatAmount(result)}</span>
      </span>}
      {compare && includeCompare && (showCompare || onToggle) && <span className={cn('col-span-2 grid grid-cols-[subgrid] items-baseline', !showCompare && 'opacity-50')}><span className={cn("relative block max-w-[240px] whitespace-normal [overflow-wrap:anywhere]", onToggle && "pl-4")}>{checkbox('compare', showCompare, 'comparison')}<span>{compare.label}</span></span><span className="shrink-0 whitespace-nowrap text-right tabular-nums">{formatAmount(compare.value)}</span></span>}
      {tie && compare && includeDifference && (showDifference || onToggle) && <span className={cn('col-span-2 grid grid-cols-[subgrid] items-baseline font-semibold', !showDifference && 'opacity-50')}><span className={cn("relative block max-w-[240px] whitespace-normal [overflow-wrap:anywhere]", onToggle && "pl-4")}>{checkbox('difference', showDifference, 'difference')}{resolvedDiffLabel}</span><span className="shrink-0 whitespace-nowrap text-right tabular-nums">{formatAmount(tie.difference)}</span></span>}
      {tie && !compare && !onToggle && <span className={cn('col-span-2 whitespace-normal [overflow-wrap:anywhere] font-semibold', tie.ties ? 'text-success' : 'text-destructive')}>{tie.ties ? '✓ Ties' : `${resolvedDiffLabel}: ${formatAmount(tie.difference)}`}</span>}
    </div>
  );
}

const tieStatus = (result: number, compareTo?: number | null) => {
  if (compareTo === null || compareTo === undefined) return null;
  const difference = Math.round((result - compareTo) * 100) / 100;
  return { ties: Math.abs(difference) < 0.005, difference };
};

function CalcAmountInput({ index, value, linked, picking, onValue, onOperator, onEnter, onPasteMany, onPick, prefix }: {
  prefix?: React.ReactNode;
  index: number;
  value: string;
  linked: boolean;
  picking: boolean;
  onValue: (value: string) => void;
  onOperator: (operator: CalcOperator) => void;
  onEnter: () => void;
  onPasteMany: (values: number[]) => void;
  onPick: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const display = focused ? draft : value === '' ? '' : formatAmount(Number(value));
  return (
    <div className="group/amount relative min-w-0">
      <Input
        data-calc-amount={index}
        aria-label={`Amount ${index + 1}`}
        inputMode="decimal"
        className={cn("h-9 min-w-0 pr-2.5 text-right text-[13px] tabular-nums", prefix ? "pl-[52px]" : "pl-7")}
        value={display}
        placeholder="0"
        onFocus={() => { setFocused(true); setDraft(value === '' ? '' : formatAmount(Number(value))); }}
        onBlur={() => setFocused(false)}
        onChange={(event) => { setDraft(formattedNumberEntry(event.currentTarget)); const parsed = parseAmount(event.target.value); onValue(parsed === null ? '' : String(parsed)); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); onEnter(); return; }
          const operator = KEY_TO_OP[event.key];
          if (index > 0 && operator && event.key !== 'x' && (event.key !== '-' || draft === '')) { event.preventDefault(); onOperator(operator); }
        }}
        onPaste={(event) => {
          const values = event.clipboardData.getData('text').split(/[\r\n\t]+/).map(parseAmount).filter((item): item is number => item !== null);
          if (values.length > 1) { event.preventDefault(); onPasteMany(values); }
        }}
      />
      <button
        type="button"
        onClick={onPick}
        aria-label={linked ? `Line ${index + 1} picked from page — pick again` : `Pick line ${index + 1} amount from page`}
        title={linked ? 'Picked from page — click to pick again' : 'Pick from page'}
        className={cn('absolute top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-[4px] text-foreground/70 transition-opacity hover:text-foreground', prefix ? 'left-8' : 'left-2', linked || picking ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 group-hover/amount:opacity-100', picking && 'bg-primary text-primary-foreground')}
      >
        {linked && !picking ? <Link2 className="h-3.5 w-3.5" /> : <Crosshair className="h-3.5 w-3.5" />}
      </button>
      {prefix && <div className="absolute left-1 top-1/2 -translate-y-1/2">{prefix}</div>}
    </div>
  );
}

const PLACE_NOUN: Partial<Record<PdfAnnotationKind, string>> = { link: 'link', comment: 'comment', callout: 'callout', signature: 'signature' };

function CanvasPage({ pdf, pageNumber, zoom, rotation, annotations, activeKind, color, fillColor, textColor, editing, watermark, editingTextId, onEditText, onEditSignature, onAdd, onSelect, selectedId, highlight, onUpdate, onDelete, placingCalc, onPlaceCalc, pickingValue, onPickValue, sourceHighlight, calculations, hoveredCalcId, onHoverCalc, pulseCalc, placeNoun, onTrialBalanceLink, onOpenAttachment, trialBalanceAccounts }: {
  placeNoun?: string | null;
  onTrialBalanceLink: (annotation: PdfAnnotation) => void;
  onOpenAttachment: (attachment: PdfAttachment) => void;
  trialBalanceAccounts: TrialBalanceAccount[];
  pdf: pdfjs.PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  rotation: number;
  annotations: PdfAnnotation[];
  activeKind: PdfAnnotationKind | null;
  color: string;
  fillColor?: string;
  textColor?: string;
  editing?: boolean;
  watermark?: PdfWatermark | null;
  editingTextId?: string | null;
  onEditText?: (id: string | null) => void;
  onEditSignature?: (annotation: PdfAnnotation) => void;
  onAdd: (annotation: PdfAnnotation) => void;
  onSelect: (id: string | null) => void;
  selectedId: string | null;
  highlight?: { id: string; page: number; x: number; y: number; width: number; height: number } | null;
  onUpdate?: (id: string, changes: Partial<PdfAnnotation>) => void;
  onDelete?: (id: string) => void;
  placingCalc?: boolean;
  onPlaceCalc?: (pageNumber: number, x: number, y: number) => void;
  pickingValue?: boolean;
  onPickValue?: (pick: { value: number; label: string; source: PdfCalcSource }) => void;
  sourceHighlight?: PdfCalcSource | null;
  calculations?: PdfCalculation[];
  hoveredCalcId?: string | null;
  onHoverCalc?: (id: string | null) => void;
  pulseCalc?: { id: string; key: number } | null;
}) {
  const selectedComment = annotations.find((item) => item.id === selectedId && item.kind === 'comment');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; x: number; y: number; width: number; height: number; moved: boolean; annotation: PdfAnnotation } | null>(null);
  const suppressClick = useRef(false);
  const suppressNextClick = () => {
    suppressClick.current = true;
    window.setTimeout(() => { suppressClick.current = false; }, 0);
  };
  const [textItems, setTextItems] = useState<{ text: string; x: number; y: number; width: number; height: number }[]>([]);
  const highlightRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 612, height: 792 });
  const [drawing, setDrawing] = useState<{ x: number; y: number }[] | null>(null);
  const [pulsingId, setPulsingId] = useState<string | null>(null);
  const [redactionDraft, setRedactionDraft] = useState<{ id: string; x: number; y: number; width: number; height: number } | null>(null);
  const [textBoxDraft, setTextBoxDraft] = useState<{ id: string; x: number; y: number; width: number; height: number } | null>(null);

  useEffect(() => {
    if (!pulseCalc) return;
    const id = pulseCalc.id;
    setPulsingId(id);
    const scroll = window.setTimeout(() => document.querySelector(`[data-calc-id="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
    const clear = window.setTimeout(() => setPulsingId((current) => (current === id ? null : current)), 2150);
    return () => { window.clearTimeout(scroll); window.clearTimeout(clear); };
  }, [pulseCalc]);

  useEffect(() => {
    if (!highlight || highlight.page !== pageNumber) return;
    const timer = window.setTimeout(() => highlightRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
    return () => window.clearTimeout(timer);
  }, [highlight, pageNumber]);

  useEffect(() => {
    let cancelled = false;
    let task: pdfjs.RenderTask | null = null;
    void pdf.getPage(pageNumber).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({ scale: 1.25 * zoom, rotation: (page.rotate + rotation) % 360 });
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      if (!context) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      setSize({ width: viewport.width, height: viewport.height });
      void page.getTextContent().then((content) => {
        if (cancelled) return;
        setTextItems(content.items.flatMap((raw) => {
          if (!('str' in raw) || !raw.str.trim()) return [];
          const item = raw as unknown as TextItemLike;
          const [vx, vy] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
          const h = (Math.hypot(item.transform[2], item.transform[3]) || item.height || 10) * viewport.scale;
          return [{ text: item.str, x: vx / viewport.width * 100, y: (vy - h) / viewport.height * 100, width: item.width * viewport.scale / viewport.width * 100, height: h / viewport.height * 100 }];
        }));
      });
      task = page.render({ canvas, canvasContext: context, viewport });
      return task.promise;
    }).catch(() => undefined);
    return () => { cancelled = true; task?.cancel(); };
  }, [pdf, pageNumber, zoom, rotation]);

  const relative = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - rect.left) / rect.width) * 100, y: ((event.clientY - rect.top) / rect.height) * 100 };
  };

  const pickAt = async (x: number, y: number) => {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    const content = await page.getTextContent();
    const items = content.items.map((raw) => raw as unknown as TextItemLike).filter((item) => typeof item.str === 'string' && item.str.trim() !== '').map((item) => {
      const [vx, vy] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
      const fontHeight = Math.hypot(item.transform[2], item.transform[3]) || item.height || 10;
      const height = (fontHeight / viewport.height) * 100;
      return { str: item.str.trim(), x: (vx / viewport.width) * 100, y: (vy / viewport.height) * 100 - height, width: (item.width / viewport.width) * 100, height };
    });
    const numbers = items.map((item) => ({ ...item, value: parseAmount(item.str) })).filter((item) => item.value !== null);
    const distance = (item: { x: number; y: number; width: number; height: number }) => {
      const dx = x < item.x ? item.x - x : x > item.x + item.width ? x - item.x - item.width : 0;
      const dy = y < item.y ? item.y - y : y > item.y + item.height ? y - item.y - item.height : 0;
      return Math.hypot(dx, dy * 1.5);
    };
    const best = numbers.sort((a, b) => distance(a) - distance(b))[0];
    if (!best || distance(best) > 4) { toast.error('No number found there. Click directly on a figure.'); return; }
    const centre = best.y + best.height / 2;
    const label = items
      .filter((item) => item.x + item.width <= best.x + 0.5 && Math.abs(item.y + item.height / 2 - centre) < best.height * 0.7 && parseAmount(item.str) === null)
      .sort((a, b) => a.x - b.x).map((item) => item.str).join(' ').replace(/[.\s$]+$/, '').trim();
    onPickValue?.({ value: best.value as number, label, source: { page: pageNumber, x: best.x, y: best.y, width: best.width, height: best.height } });
  };

  const [hintPos, setHintPos] = useState<{ x: number; y: number } | null>(null);
  const addAtPoint = (event: React.MouseEvent<HTMLDivElement>) => {
    if (pickingValue && onPickValue) {
      const { x, y } = relative(event);
      void pickAt(x, y).catch(() => toast.error('Unable to read figures on this page.'));
      return;
    }
    if (placingCalc && onPlaceCalc) {
      const { x, y } = relative(event);
      onPlaceCalc(pageNumber, x, y);
      return;
    }
    if (suppressClick.current) { suppressClick.current = false; return; }
    if (!activeKind) { onSelect(null); onEditText?.(null); return; }
    if (activeKind === 'freehand' || activeKind === 'redaction' || activeKind === 'strikeout') return;
    const { x, y } = relative(event);
    const isPoint = activeKind === 'comment' || activeKind === 'link' || activeKind === 'trial-balance';
    const isRichBox = activeKind === 'text' || activeKind === 'callout';
    const isShapeWithFill = isRichBox || activeKind === 'rectangle' || activeKind === 'circle';
    const isSig = activeKind === 'signature';
    // Text boxes start small and size to their text as the user types (see PdfRichTextBox auto-fit).
    const isAutoFit = activeKind === 'text';
    onAdd({
      id: crypto.randomUUID(), kind: activeKind, page: pageNumber, x, y,
      width: isPoint ? 4 : isAutoFit ? Math.min(8, 100 - x) : isRichBox || isSig ? 24 : 18,
      height: isPoint ? 4 : isAutoFit ? Math.min(3, 100 - y) : isRichBox ? 8 : isSig ? 11 : 5,
      ...(isAutoFit ? { autoFit: true } : {}),
      color: activeKind === 'comment' ? '#f59e0b' : activeKind === 'link' ? '#1C63A6' : activeKind === 'trial-balance' ? '#2563eb' : color,
      ...(isShapeWithFill && fillColor ? { fillColor } : {}),
      ...(isRichBox && textColor ? { textColor } : {}),
    });
  };


  const startDraw = (event: React.MouseEvent<HTMLDivElement>) => {
    if (activeKind !== 'freehand' && activeKind !== 'redaction') return;
    setDrawing([relative(event)]);
  };
  const moveDraw = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!drawing) return;
    const point = relative(event);
    setDrawing((current) => (current ? [...current, point] : current));
  };
  const endDraw = () => {
    if (!drawing) return;
    const points = drawing;
    setDrawing(null);
    if (points.length < 2) return;
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    onAdd({
      id: crypto.randomUUID(), kind: activeKind === 'redaction' ? 'redaction' : 'freehand', page: pageNumber,
      x: Math.min(...xs), y: Math.min(...ys),
      width: Math.max(1, Math.max(...xs) - Math.min(...xs)), height: Math.max(1, Math.max(...ys) - Math.min(...ys)),
      color: activeKind === 'redaction' ? '#111827' : color, points: activeKind === 'redaction' ? undefined : points,
    });
  };

  const polyline = (points: { x: number; y: number }[]) => points.map((point) => `${point.x},${point.y}`).join(' ');
  const applyStrikeSelection = () => {
    if (activeKind !== 'strikeout' || !pageRef.current) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!pageRef.current.contains(range.commonAncestorContainer)) return;
    const bounds = pageRef.current.getBoundingClientRect();
    const rectangles = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0).sort((a, b) => a.top - b.top || a.left - b.left);
    const lines: { left: number; top: number; right: number; bottom: number }[] = [];
    for (const rect of rectangles) {
      const line = lines.find((item) => Math.abs(item.top - rect.top) < rect.height * 0.5);
      if (line) { line.left = Math.min(line.left, rect.left); line.right = Math.max(line.right, rect.right); line.bottom = Math.max(line.bottom, rect.bottom); }
      else lines.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
    }
    if (!lines.length) return;
    const regions = lines.map((line) => ({ x: (line.left - bounds.left) / bounds.width * 100, y: (line.top - bounds.top) / bounds.height * 100, width: (line.right - line.left) / bounds.width * 100, height: (line.bottom - line.top) / bounds.height * 100 }));
    const x = Math.min(...regions.map((r) => r.x));
    const y = Math.min(...regions.map((r) => r.y));
    onAdd({ id: crypto.randomUUID(), kind: 'strikeout', page: pageNumber, x, y, width: Math.max(...regions.map((r) => r.x + r.width)) - x, height: Math.max(...regions.map((r) => r.y + r.height)) - y, color, regions });
    selection.removeAllRanges();
    suppressClick.current = true;
  };

  const startDrag = (event: React.PointerEvent<HTMLDivElement>, annotation: PdfAnnotation) => {
    if (activeKind || placingCalc || pickingValue || !onUpdate || event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const bounds = pageRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const item = event.currentTarget.getBoundingClientRect();
    dragRef.current = { id: annotation.id, startX: event.clientX, startY: event.clientY, x: annotation.x, y: annotation.y, width: item.width / bounds.width * 100, height: item.height / bounds.height * 100, moved: false, annotation };
  };
  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const bounds = pageRef.current?.getBoundingClientRect();
    if (!drag || drag.id !== event.currentTarget.dataset.annotationId || !bounds) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) < 3 && !drag.moved) return;
    drag.moved = true;
    const x = Math.max(0, Math.min(100 - drag.width, drag.annotation.x + dx / bounds.width * 100));
    const y = Math.max(0, Math.min(100 - drag.height, drag.annotation.y + dy / bounds.height * 100));
    drag.x = x; drag.y = y;
    event.currentTarget.style.left = `${x}%`;
    event.currentTarget.style.top = `${y}%`;
  };
  const endDrag = (event: React.PointerEvent<HTMLDivElement>, cancel = false) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.currentTarget.dataset.annotationId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (drag.moved) {
      suppressClick.current = true;
      if (cancel) { event.currentTarget.style.left = `${drag.annotation.x}%`; event.currentTarget.style.top = `${drag.annotation.y}%`; }
      else {
        const dx = drag.x - drag.annotation.x; const dy = drag.y - drag.annotation.y;
        onUpdate?.(drag.id, { x: drag.x, y: drag.y, ...(drag.annotation.points ? { points: drag.annotation.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) } : {}), ...(drag.annotation.regions ? { regions: drag.annotation.regions.map((region) => ({ ...region, x: region.x + dx, y: region.y + dy })) } : {}) });
      }
    }
  };


  return (
    <div
      ref={pageRef}
      data-pdf-page={pageNumber}
      className={cn('relative shrink-0 overflow-hidden rounded-[4px] border border-border bg-card shadow-[0_2px_10px_hsl(220_30%_50%/0.12)]', (activeKind || placingCalc || pickingValue) && 'cursor-crosshair')}
      style={{ width: size.width, height: size.height }}
      onClick={addAtPoint}
      onMouseDown={startDraw}
      onMouseMove={(event) => { if (placeNoun) { const rect = event.currentTarget.getBoundingClientRect(); setHintPos({ x: event.clientX - rect.left, y: event.clientY - rect.top }); } moveDraw(event); }}
      onMouseUp={() => { endDraw(); applyStrikeSelection(); }}
      onMouseLeave={(event) => { setHintPos(null); endDraw(); }}
    >
      {placeNoun && hintPos && <div className="pointer-events-none absolute z-40 whitespace-nowrap rounded-[6px] bg-foreground px-2 py-1 text-[11px] font-medium text-background" style={{ left: hintPos.x + 14, top: hintPos.y + 14 }}>Click to place {placeNoun}</div>}
      <canvas ref={canvasRef} className="block" />
      {watermark && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            key={watermark.id}
            data-pdf-watermark={watermark.id}
            className="absolute inset-0 flex select-none items-center justify-center whitespace-nowrap font-bold"
            style={{
              color: watermark.color || '#595959',
              opacity: watermark.opacity,
              fontSize: `${watermark.fontSize * zoom}px`,
              transform: `rotate(${-watermark.rotation}deg)`,
            }}
          >
            {watermark.text}
          </div>
        </div>
      )}
      {activeKind === 'strikeout' && <div className="pdf-strike-text-layer absolute inset-0 z-20 cursor-text">{textItems.map((item, index) => <span key={index} style={{ left: `${item.x}%`, top: `${item.y}%`, width: `${item.width}%`, height: `${item.height}%`, fontSize: size.height * item.height / 100 }} className="absolute whitespace-pre leading-none">{item.text}</span>)}</div>}
      {highlight && highlight.page === pageNumber && (
        <div
          ref={highlightRef}
          key={highlight.id}
          className="pointer-events-none absolute animate-pulse rounded-[2px] bg-warning/50 ring-2 ring-warning"
          style={{ left: `${highlight.x}%`, top: `${highlight.y}%`, width: `${highlight.width}%`, height: `${highlight.height}%` }}
        />
      )}
      {sourceHighlight && sourceHighlight.page === pageNumber && (
        <div className="pointer-events-none absolute z-30 rounded-[2px] bg-primary/15 ring-2 ring-primary" style={{ left: `${sourceHighlight.x - 0.4}%`, top: `${sourceHighlight.y - 0.3}%`, width: `${sourceHighlight.width + 0.8}%`, height: `${sourceHighlight.height + 0.6}%` }} />
      )}
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        {drawing && activeKind === 'freehand' && <polyline points={polyline(drawing)} fill="none" stroke={color} strokeWidth={0.4} vectorEffect="non-scaling-stroke" />}
        {drawing && activeKind === 'redaction' && <rect x={Math.min(...drawing.map((p) => p.x))} y={Math.min(...drawing.map((p) => p.y))} width={Math.max(...drawing.map((p) => p.x)) - Math.min(...drawing.map((p) => p.x))} height={Math.max(...drawing.map((p) => p.y)) - Math.min(...drawing.map((p) => p.y))} className="fill-foreground/70" />}
      </svg>
      {annotations.map((storedAnnotation) => {
        const annotation = isCalculationAnnotation(storedAnnotation, calculations) ? { ...storedAnnotation, kind: 'calculation' as const } : storedAnnotation;
        const isRichBox = annotation.kind === 'text' || annotation.kind === 'callout';
        const isEditingText = !!editing && editingTextId === annotation.id && isRichBox;
        const boxRect = annotation.kind === 'redaction' && redactionDraft?.id === annotation.id
          ? redactionDraft
          : isRichBox && textBoxDraft?.id === annotation.id
            ? textBoxDraft
            : annotation;
        const tbTooltip = annotation.engagementLink
          ? engagementLinkTooltip(annotation.engagementLink)
          : (() => { const link = resolveTrialBalanceLink(annotation, trialBalanceAccounts); return link ? trialBalanceLinkTooltip(link, trialBalanceAccounts) : annotation.label; })();
        return (
        <div
          key={annotation.id}
          data-annotation-id={annotation.id}
          onPointerDown={(event) => { if (!isEditingText) startDrag(event, annotation); }}
          onPointerMove={moveDrag}
          onPointerUp={(event) => endDrag(event)}
          onPointerCancel={(event) => endDrag(event, true)}
          onDoubleClick={(event) => {
            if (!editing || activeKind) return;
            if (isRichBox) {
              event.stopPropagation();
              onSelect(annotation.id);
              onEditText?.(annotation.id);
            } else if (annotation.kind === 'signature') {
              event.stopPropagation();
              onSelect(annotation.id);
              onEditSignature?.(annotation);
            }
          }}
          data-calc-id={annotation.kind === 'calculation' ? annotation.id : undefined}
          onMouseEnter={annotation.kind === 'calculation' ? () => onHoverCalc?.(annotation.id) : undefined}
          onMouseLeave={annotation.kind === 'calculation' ? () => onHoverCalc?.(null) : undefined}
          onClick={(event) => {
            event.stopPropagation();
            if (suppressClick.current) { suppressClick.current = false; return; }
            if (annotation.attachment && !activeKind) { onSelect(annotation.id); onOpenAttachment(annotation.attachment); return; }
            if ((annotation.kind === 'trial-balance' || annotation.engagementLink) && !activeKind) { onTrialBalanceLink(annotation); return; }
            onSelect(annotation.id);
            if (annotation.kind === 'link' && !activeKind && annotation.value && /^https?:\/\//i.test(annotation.value)) {
              window.open(annotation.value, '_blank', 'noopener,noreferrer');
            }
          }}
          className={cn(
            'absolute touch-none border-2',
            !isEditingText && 'select-none',
            isEditingText && 'z-30 overflow-visible',
            (annotation.kind === 'freehand' || annotation.kind === 'signature' || (annotation.kind === 'strikeout' && annotation.regions)) && 'border-none',
            activeKind || pickingValue || placingCalc ? 'pointer-events-none' : 'cursor-pointer',
            !activeKind && !pickingValue && (annotation.kind === 'link' || annotation.kind === 'trial-balance' || annotation.kind === 'comment') && 'outline-none hover:outline hover:outline-1 hover:outline-offset-2 hover:outline-primary/50',
            annotation.kind === 'calculation' && 'border-none rounded-[4px]',
            annotation.kind === 'calculation' && pulsingId === annotation.id && 'animate-pulse',
            annotation.kind === 'signature' && 'rounded-[4px]',
            selectedId === annotation.id && annotation.kind !== 'calculation' && 'ring-2 ring-primary ring-offset-1',
            annotation.kind === 'comment' && 'flex items-center justify-center rounded-sm border-none bg-warning text-warning-foreground',
            (annotation.kind === 'link' || annotation.kind === 'trial-balance') && 'flex max-w-[60%] items-center gap-1 whitespace-nowrap rounded-full border-none bg-primary/10 px-2 py-0.5',
            annotation.kind === 'underline' && 'border-x-0 border-t-0',
            annotation.kind === 'strikeout' && !annotation.regions && 'border-x-0 border-b-0 top-auto',
            annotation.kind === 'highlight' && 'border-none opacity-40',
            annotation.kind === 'redaction' && 'bg-foreground border-foreground',
            annotation.kind === 'circle' && 'rounded-full',
            annotation.kind === 'squiggly' && 'border-none',
            annotation.kind === 'callout' && 'rounded-[4px]',
          )}
          style={{
            left: `${boxRect.x}%`, top: `${boxRect.y}%`,
            width: annotation.kind === 'link' || annotation.kind === 'trial-balance' || annotation.kind === 'calculation' || annotation.kind === 'signature' ? 'auto' : `${boxRect.width}%`,
            height: annotation.kind === 'link' || annotation.kind === 'trial-balance' || annotation.kind === 'calculation' || annotation.kind === 'signature' ? 'auto' : `${boxRect.height}%`,
            borderColor: isRichBox && annotation.noBorder ? 'transparent' : annotation.color,
            backgroundColor: annotation.kind === 'highlight' ? annotation.color : (isRichBox || annotation.kind === 'rectangle' || annotation.kind === 'circle') ? (annotation.fillColor ?? 'transparent') : undefined,
            boxShadow: annotation.kind === 'calculation' && (pulsingId === annotation.id || hoveredCalcId === annotation.id) ? `0 0 0 3px ${annotation.color}66` : undefined,
          }}
          title={annotation.kind === 'trial-balance' ? tbTooltip : annotation.kind === 'link' ? annotation.attachment ? attachmentTooltip(annotation.attachment) : annotation.engagementLink ? engagementLinkTooltip(annotation.engagementLink) : annotation.value ?? annotation.label : annotation.kind === 'signature' ? formatSignatureListTitle(annotation) : annotation.label}
        >
          {annotation.kind === 'freehand' && annotation.points && <svg className="h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points={annotation.points.map((p) => `${(p.x - annotation.x) / annotation.width * 100},${(p.y - annotation.y) / annotation.height * 100}`).join(' ')} fill="none" stroke={annotation.color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" /></svg>}
          {annotation.kind === 'strikeout' && annotation.regions && <svg className="h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">{annotation.regions.map((r, index) => <line key={index} x1={(r.x - annotation.x) / annotation.width * 100} x2={(r.x + r.width - annotation.x) / annotation.width * 100} y1={(r.y + r.height / 2 - annotation.y) / annotation.height * 100} y2={(r.y + r.height / 2 - annotation.y) / annotation.height * 100} stroke={annotation.color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}</svg>}
          {annotation.kind === 'squiggly' && <svg className="h-full w-full" viewBox="0 0 100 20" preserveAspectRatio="none"><path d="M0 16 Q2.5 10 5 16 T10 16 T15 16 T20 16 T25 16 T30 16 T35 16 T40 16 T45 16 T50 16 T55 16 T60 16 T65 16 T70 16 T75 16 T80 16 T85 16 T90 16 T95 16 T100 16" fill="none" stroke={annotation.color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>}
          {isRichBox && (
            <>
              <PdfRichTextBox
                annotation={annotation}
                editing={isEditingText}
                canEdit={!!editing}
                colors={COLORS}
                currentHeightPct={boxRect.height}
                onCommit={(changes) => {
                  setTextBoxDraft((current) => (current?.id === annotation.id ? null : current));
                  onUpdate?.(annotation.id, changes);
                }}
                onFillColor={(nextFill) => onUpdate?.(annotation.id, { fillColor: nextFill })}
                onBorderColor={(nextBorder) => onUpdate?.(annotation.id, nextBorder === null ? { noBorder: true } : { color: nextBorder, noBorder: false })}
                onAutoFit={(size) => {
                  setTextBoxDraft((current) => {
                    const base = current?.id === annotation.id ? current : { x: annotation.x, y: annotation.y, width: annotation.width, height: annotation.height };
                    return { id: annotation.id, ...base, width: size.width, height: size.height };
                  });
                }}
                onAutoGrowHeight={(nextHeight) => {
                  setTextBoxDraft((current) => {
                    const base = current?.id === annotation.id ? current : { x: annotation.x, y: annotation.y, width: annotation.width, height: annotation.height };
                    return { id: annotation.id, ...base, height: nextHeight };
                  });
                }}
                onClose={() => {
                  setTextBoxDraft((current) => (current?.id === annotation.id ? null : current));
                  onEditText?.(null);
                }}
              />
              <ResizableTextBoxHandles
                rect={{ x: boxRect.x, y: boxRect.y, width: boxRect.width, height: boxRect.height }}
                visible={!!editing && (selectedId === annotation.id || isEditingText) && !activeKind && !placingCalc && !pickingValue}
                onResizePreview={(next) => setTextBoxDraft(next ? { id: annotation.id, ...next } : null)}
                onResizeCommit={(next, { resizedVertically }) => {
                  suppressNextClick();
                  const bounds = pageRef.current?.getBoundingClientRect();
                  const contentEl = pageRef.current?.querySelector<HTMLElement>(
                    `[data-annotation-id="${annotation.id}"] [role="textbox"], [data-annotation-id="${annotation.id}"] [data-rich-text-content]`,
                  );
                  let nextHeight = next.height;
                  let fixedHeight = annotation.fixedHeight;
                  if (bounds && bounds.height > 0 && contentEl) {
                    const neededPx = contentEl.scrollHeight + 12;
                    const newBoxPx = (next.height / 100) * bounds.height;
                    if (resizedVertically) {
                      fixedHeight = newBoxPx + 1 < neededPx;
                    } else if (!annotation.fixedHeight && neededPx > newBoxPx + 1) {
                      nextHeight = Math.min(100 - next.y, (neededPx / bounds.height) * 100);
                    }
                  }
                  // A manual resize means the user has chosen the size, so the box stops following its text.
                  onUpdate?.(annotation.id, { x: next.x, y: next.y, width: next.width, height: nextHeight, fixedHeight, ...(annotation.autoFit ? { autoFit: false } : {}) });
                }}
              />
            </>
          )}
          {annotation.kind === 'signature' && (
            <ResizableSignatureStamp
              annotation={annotation}
              scale={(annotation.stampScale ?? 1) * zoom}
              minimumScale={0.5 * zoom}
              selected={!!editing && selectedId === annotation.id && !activeKind && !placingCalc && !pickingValue}
              onCommit={({ scale, width, height, dx, dy }) => {
                const bounds = pageRef.current?.getBoundingClientRect();
                if (!bounds) return;
                suppressNextClick();
                onUpdate?.(annotation.id, {
                  stampScale: scale / zoom,
                  x: annotation.x + (dx / bounds.width) * 100,
                  y: annotation.y + (dy / bounds.height) * 100,
                  width: (width / bounds.width) * 100,
                  height: (height / bounds.height) * 100,
                });
              }}
            />
          )}
          {annotation.kind === 'redaction' && (
            <ResizableRedactionBox
              rect={{ x: annotation.x, y: annotation.y, width: annotation.width, height: annotation.height }}
              selected={!!editing && selectedId === annotation.id && !activeKind && !placingCalc && !pickingValue}
              onResizePreview={(next) => setRedactionDraft(next ? { id: annotation.id, ...next } : null)}
              onResizeCommit={(next) => { suppressNextClick(); onUpdate?.(annotation.id, next); }}
              onDelete={() => { onDelete?.(annotation.id); onSelect(null); }}
            />
          )}
          {annotation.kind === 'comment'  && (
            <>
              <MessageSquare className="h-3 w-3" />
              {!!annotation.replies?.length && (
                <span className="absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground">{annotation.replies.length}</span>
              )}
            </>
          )}
          {annotation.kind === 'link' && (
            <Tooltip><TooltipTrigger asChild><span className="flex min-w-0 items-center gap-1">
              {annotation.attachment ? <Paperclip className="h-3 w-3 shrink-0" style={{ color: annotation.color }} /> : <Link2 className="h-3 w-3 shrink-0" style={{ color: annotation.color }} />}
              <span className="truncate text-[10px] font-medium underline" style={{ color: annotation.color }}>{annotation.value ?? annotation.label}</span>
            </span></TooltipTrigger><TooltipContent>{annotation.attachment ? attachmentTooltip(annotation.attachment) : annotation.engagementLink ? engagementLinkTooltip(annotation.engagementLink) : annotation.value ?? annotation.label}</TooltipContent></Tooltip>
          )}
          {annotation.kind === 'trial-balance' && (
            <Tooltip><TooltipTrigger asChild><span className="flex min-w-0 items-center gap-1">
              <Landmark className="h-3 w-3 shrink-0" style={{ color: annotation.color }} />
              <span className="truncate text-[10px] font-medium" style={{ color: annotation.color }}>{annotation.label ?? annotation.value}</span>
            </span></TooltipTrigger><TooltipContent>{tbTooltip}</TooltipContent></Tooltip>
          )}
          {annotation.kind === 'image' && annotation.value && <img src={annotation.value} alt={annotation.label ?? 'Inserted image'} className="h-full w-full object-contain" />}
          {annotation.kind === 'calculation' && (() => {
            const calc = resolveCalculation(annotation, calculations);
            const resultOnly = calc.style === 'result';
            return <ResizableCalculationStamp scale={(annotation.stampScale ?? 1) * zoom} minimumScale={zoom} selected={selectedId === annotation.id && !activeKind && !placingCalc && !pickingValue} onCommit={({ scale, width, height, dx, dy }) => {
              const bounds = pageRef.current?.getBoundingClientRect();
              if (!bounds) return;
              suppressClick.current = true;
              onUpdate?.(annotation.id, { stampScale: scale / zoom, x: annotation.x + dx / bounds.width * 100, y: annotation.y + dy / bounds.height * 100, width: width / bounds.width * 100, height: height / bounds.height * 100 });
            }}><CalcStamp title={calc.title} color={calc.color} result={calc.result} style={resultOnly ? 'result' : 'full'} tie={resultOnly || (calc.visibleLines && calc.includeDifference === false) ? null : tieStatus(calc.result, calc.compareTo)} compare={!resultOnly && calc.visibleLines && calc.compareTo != null ? { label: calc.compareLabel ?? '', value: calc.compareTo } : null} resultLabel={calc.resultLabel} differenceLabel={calc.differenceLabel} includeCompare={calc.includeCompare ?? true} includeDifference={calc.includeDifference ?? true} showResult={resultOnly || (calc.showResult ?? true)} showCompare={calc.showCompare} showDifference={calc.showDifference} rows={calc.values.map((value, index) => ({ value, operator: calc.operators?.[index] ?? '+', label: calc.comments?.[index] ?? '', visible: calc.visibleLines?.[index] }))} /></ResizableCalculationStamp>;
          })()}
        </div>
      ); })}
      {selectedComment && onUpdate && (
        <div
          className="absolute z-40"
          style={{ left: `${Math.min(Math.max(selectedComment.x + 3, 0), 55)}%`, top: `${Math.min(Math.max(selectedComment.y - 1, 0), 85)}%` }}
          onClick={(event) => event.stopPropagation()}
        >
          <PdfCommentNote
            annotation={selectedComment}
            onChange={(changes) => onUpdate(selectedComment.id, changes)}
            onDelete={() => { onDelete?.(selectedComment.id); onSelect(null); }}
            onClose={() => onSelect(null)}
          />
        </div>
      )}
    </div>
  );
}

function Thumbnail({ pdf, pageNumber, active, onClick, label, rotation = 0, selected, onToggleSelect }: {
  pdf: pdfjs.PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  onClick: () => void;
  label?: number;
  rotation?: number;
  selected?: boolean;
  onToggleSelect?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let task: pdfjs.RenderTask | null = null;
    void pdf.getPage(pageNumber).then((page) => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext('2d');
      if (!canvas || !context) return;
      const viewport = page.getViewport({ scale: 0.22, rotation: (page.rotate + rotation) % 360 });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      task = page.render({ canvas, canvasContext: context, viewport });
      return task.promise;
    }).catch(() => undefined);
    return () => task?.cancel();
  }, [pdf, pageNumber, rotation]);
  return (
    <div className={cn('relative w-full rounded-[8px] border bg-card p-2', active ? 'border-primary bg-primary/10' : 'border-transparent hover:bg-muted')}>
      {onToggleSelect && (
        <input
          type="checkbox"
          checked={!!selected}
          onChange={onToggleSelect}
          aria-label={`Select page ${label ?? pageNumber}`}
          className="absolute left-2 top-2 h-3.5 w-3.5 cursor-pointer accent-primary"
        />
      )}
      <button type="button" onClick={onClick} className="block w-full">
        <canvas ref={canvasRef} className="mx-auto max-w-full border border-border bg-card" />
        <span className="mt-1 block text-[11px] text-foreground">{label ?? pageNumber}</span>
      </button>
    </div>
  );
}


type DocImage = { id: string; page: number; index: number; x: number; y: number; width: number; height: number; pixelWidth: number; pixelHeight: number; thumb: string };

function multiply(a: number[], b: number[]) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function PdfWorkspace({ documentId, popout = false }: { documentId: string; popout?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { engagementId } = useParams<{ engagementId: string }>();
  const trialBalanceAccounts = useTrialBalanceAccounts(engagementId ?? '');
  const [document, setDocument] = useState<PdfDocumentRecord | null>(null);
  const [pdf, setPdf] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [sourceBytes, setSourceBytes] = useState<Uint8Array | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(() => Math.max(1, Number(new URLSearchParams(window.location.search).get('page')) || 1));
  const [zoom, setZoom] = useState(1);
  const [editing, setEditing] = useState(popout);
  const [activePanel, setActivePanel] = useState<ToolId>('annotations');
  const [toolsCollapsed, setToolsCollapsed] = useState(false);
  const [simulateProtected, setSimulateProtected] = useState(() => new URLSearchParams(window.location.search).get('protected') === '1');
  const [saveStatus, setSaveStatus] = useState<PdfSaveStatus>('idle');
  const [viewerWidth, setViewerWidth] = useState(0);
  const viewerRef = useRef<HTMLDivElement>(null);
  const [nativePageWidth, setNativePageWidth] = useState(765);
  const [activeKind, setActiveKind] = useState<PdfAnnotationKind | null>(null);
  const [defaultStyle, setDefaultStyle] = useState<PdfAnnotationStyleDefaults>(SYSTEM_ANNOTATION_STYLE_DEFAULTS);
  const defaultStyleRef = useRef<PdfAnnotationStyleDefaults>(SYSTEM_ANNOTATION_STYLE_DEFAULTS);
  const defaultStyleEditedRef = useRef(false);
  const [activeColor, setActiveColor] = useState(SYSTEM_ANNOTATION_STYLE_DEFAULTS.borderColor);
  const [activeFillColor, setActiveFillColor] = useState<string | undefined>(SYSTEM_ANNOTATION_STYLE_DEFAULTS.fillColor ?? undefined);
  const [activeTextColor, setActiveTextColor] = useState(SYSTEM_ANNOTATION_STYLE_DEFAULTS.textColor);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [pendingAnnotation, setPendingAnnotation] = useState<PdfAnnotation | null>(null);
  const [pendingValue, setPendingValue] = useState('');
  const [signatureDialog, setSignatureDialog] = useState<{ annotation: PdfAnnotation; isEdit: boolean } | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState<PdfAttachment | null>(null);
  const [selectedTbCell, setSelectedTbCell] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void loadPdfAnnotationDefaults().then((loaded) => {
      if (!active || defaultStyleEditedRef.current) return;
      defaultStyleRef.current = loaded;
      setDefaultStyle(loaded);
      setActiveColor(loaded.borderColor);
      setActiveFillColor(loaded.fillColor ?? undefined);
      setActiveTextColor(loaded.textColor);
    });
    const unsubscribe = subscribePdfAnnotationDefaults((next) => {
      defaultStyleRef.current = next;
      setDefaultStyle(next);
      setActiveColor(next.borderColor);
      setActiveFillColor(next.fillColor ?? undefined);
      setActiveTextColor(next.textColor);
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  const applyDefaultStyle = useCallback((patch: Partial<PdfAnnotationStyleDefaults>) => {
    defaultStyleEditedRef.current = true;
    const next: PdfAnnotationStyleDefaults = { ...defaultStyleRef.current, ...patch };
    if (!next.noBorder) delete next.noBorder;
    defaultStyleRef.current = next;
    setDefaultStyle(next);
    setActiveColor(next.borderColor);
    setActiveFillColor(next.fillColor ?? undefined);
    setActiveTextColor(next.textColor);
    void savePdfAnnotationDefaults(next).catch(() => {
      toast.error('Unable to save your default annotation style.');
    });
  }, []);

  const [editState, setEditState] = useState<PdfEditState>(emptyPdfEditState());
  const editStateRef = useRef<PdfEditState>(editState);
  editStateRef.current = editState;
  const [undoStack, setUndoStack] = useState<UndoStack<PdfUndoSnapshot>>(() => emptyUndoStack());
  const undoStackRef = useRef<UndoStack<PdfUndoSnapshot>>(undoStack);
  undoStackRef.current = undoStack;
  const [savedState, setSavedState] = useState<PdfEditState>(emptyPdfEditState());
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [searchIndex, setSearchIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchHighlight, setSearchHighlight] = useState<{ id: string; page: number; x: number; y: number; width: number; height: number } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.3);
  const [watermarkRotation, setWatermarkRotation] = useState(45);
  const [watermarkFontSize, setWatermarkFontSize] = useState(48);
  const [watermarkColor, setWatermarkColor] = useState('#595959');
  const [watermarkScope, setWatermarkScope] = useState<WatermarkScopeMode>('all');
  const [watermarkRange, setWatermarkRange] = useState('');
  const [watermarkRangeError, setWatermarkRangeError] = useState<string | null>(null);
  const [editingWatermarkId, setEditingWatermarkId] = useState<string | null>(null);
  const [selectedPages, setSelectedPages] = useState<number[]>([]);
  const [docImages, setDocImages] = useState<DocImage[]>([]);
  const [scanningImages, setScanningImages] = useState(false);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const [userPassword, setUserPassword] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [decryptPassword, setDecryptPassword] = useState('');
  const [bookmarkTitle, setBookmarkTitle] = useState('');
  const [properties, setProperties] = useState<PdfDocumentProperties>(emptyPdfEditState().properties ?? { title: '', author: '', subject: '', keywords: '', creator: '' });
  const [detectedFonts, setDetectedFonts] = useState<string[]>([]);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [calcTitle, setCalcTitle] = useState('');
  const [calcColor, setCalcColor] = useState(COLORS[0]);
  const [calcRows, setCalcRows] = useState<CalcRow[]>([emptyCalcRow()]);
  const [calcPick, setCalcPick] = useState<{ target: 'row'; index: number } | { target: 'compare' } | null>(null);
  const [calcHover, setCalcHover] = useState<PdfCalcSource | null>(null);
  const [hoveredCalcId, setHoveredCalcId] = useState<string | null>(null);
  const [pulseCalc, setPulseCalc] = useState<{ id: string; key: number } | null>(null);
  const [calcDescError, setCalcDescError] = useState(false);
  const wasPickingCalc = useRef(false);

  // Pick overlays must never outlive pick mode (including Escape and toggle cancellation).
  useEffect(() => {
    if (calcPick || wasPickingCalc.current) {
      setCalcHover(null);
      setSearchHighlight(null);
    }
    wasPickingCalc.current = !!calcPick;
  }, [calcPick]);
  const [calcCompare, setCalcCompare] = useState<{ value: number; label: string; source?: PdfCalcSource | null } | null>(null);
  const [calcResultOverride, setCalcResultOverride] = useState<number | null>(null);
  const [calcResultDraft, setCalcResultDraft] = useState<string | null>(null);
  const [calcResultLabel, setCalcResultLabel] = useState('Result');
  const [calcDifferenceLabel, setCalcDifferenceLabel] = useState('Difference');
  const [calcShowResult, setCalcShowResult] = useState(true);
  const [calcShowCompare, setCalcShowCompare] = useState(true);
  const [calcShowDifference, setCalcShowDifference] = useState(true);
  const [calcIncludeCompare, setCalcIncludeCompare] = useState(true);
  const [calcIncludeDifference, setCalcIncludeDifference] = useState(true);
  const [editingCalcId, setEditingCalcId] = useState<string | null>(null);
  const [showCalcHeader, setShowCalcHeader] = useState(true);
  const [placedCalcSearch, setPlacedCalcSearch] = useState('');
  const [editPanelWidth, setEditPanelWidth] = useState(() => window.innerWidth >= 1280 ? 520 : 408);
  const [calcPlacement, setCalcPlacement] = useState(false);
  const calcPreviewSize = useRef({ scale: 1, width: 120, height: 30 });
  const [calcPreviewInitialScale, setCalcPreviewInitialScale] = useState(1);
  const captureCalcPreviewSize = useCallback((size: { scale: number; width: number; height: number }) => { calcPreviewSize.current = size; }, []);
  useEffect(() => {
    if (!activeKind || (!PLACE_NOUN[activeKind] && activeKind !== 'redaction')) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setActiveKind(null); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeKind]);
  
  useEffect(() => {
    if (!calcPlacement && !calcPick) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { setCalcPlacement(false); setCalcPick(null); } };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [calcPlacement, calcPick]);
  const [lukaQuestion, setLukaQuestion] = useState('');
  const [lukaAnswer, setLukaAnswer] = useState('');
  const [lukaLoading, setLukaLoading] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let currentUrl: string | null = null;
    let cancelled = false;
    const load = async (attempt: number): Promise<void> => {
      setLoading(true);
      setError('');
      try {
        const record = await getPdfDocument(documentId);
        const url = await getPdfBlobUrl(record.storage_path);
        currentUrl = url;
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
        const loadedPdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
        const state = { ...emptyPdfEditState(), ...(record.edit_state ?? {}) } as PdfEditState;
        if (!state.pageOrder.length) state.pageOrder = Array.from({ length: loadedPdf.numPages }, (_, index) => index + 1);
        if (cancelled) { URL.revokeObjectURL(url); return; }
        setDocument(record);
        setBlobUrl(url);
        setSourceBytes(bytes);
        setPdf(loadedPdf);
        setEditState(state);
        editStateRef.current = state;
        const freshUndo = emptyUndoStack<PdfUndoSnapshot>();
        undoStackRef.current = freshUndo;
        setUndoStack(freshUndo);
        lastPersisted.current = JSON.stringify(state);
        setSavedState(structuredClone(state));
        setProperties(state.properties ?? emptyPdfEditState().properties ?? { title: '', author: '', subject: '', keywords: '', creator: '' });
        setUserPassword(state.passwords?.user ?? '');
        setOwnerPassword(state.passwords?.owner ?? '');
        setLoading(false);
      } catch (reason) {
        if (cancelled) return;
        if (attempt < 2) {
          if (currentUrl) { URL.revokeObjectURL(currentUrl); currentUrl = null; }
          await new Promise((resolve) => setTimeout(resolve, 600));
          void load(attempt + 1);
          return;
        }
        console.error('PDF open failed:', reason);
        setError(reason instanceof Error ? reason.message : 'Unable to open this PDF.');
        setLoading(false);
      }
    };
    void load(0);
    return () => { cancelled = true; if (currentUrl) URL.revokeObjectURL(currentUrl); };
  }, [documentId]);

  const visiblePages = editState.pageOrder.length ? editState.pageOrder : pdf ? Array.from({ length: pdf.numPages }, (_, index) => index + 1) : [];
  const currentSourcePage = visiblePages[Math.max(0, page - 1)] ?? 1;
  const pageAnnotations = editState.annotations.filter((annotation) => annotation.page === currentSourcePage);
  const activeWatermarks = useMemo(
    () => getEditStateWatermarks(editState, visiblePages.length ? visiblePages : undefined),
    [editState, visiblePages],
  );
  const currentPageWatermark = useMemo(
    () => getWatermarkForPage(activeWatermarks, currentSourcePage),
    [activeWatermarks, currentSourcePage],
  );

  // document-wide image scan replaces the old per-page detection


  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    void pdf.getPage(currentSourcePage).then(async (target) => {
      const operators = await target.getOperatorList();
      const fonts = operators.fnArray.flatMap((fn, index) => fn === pdfjs.OPS.setFont ? [String(operators.argsArray[index]?.[0] ?? '')] : []).filter(Boolean);
      if (!cancelled) setDetectedFonts([...new Set(fonts)]);
    }).catch(() => setDetectedFonts([]));
    return () => { cancelled = true; };
  }, [pdf, currentSourcePage]);

  const lastPersisted = useRef<string>('');
  const manualSave = requiresManualPdfSave(simulateProtected, editState.passwords);
  const syncChannel = useRef<BroadcastChannel | null>(null);
  const saveQueue = useMemo(() => new PdfAutoSave<PdfEditState>(
    (state) => persistPdfEditState(documentId, state),
    (status, state) => {
      setSaveStatus(status);
      if (state) {
        lastPersisted.current = JSON.stringify(state);
        setSavedState(structuredClone(state));
        syncChannel.current?.postMessage(state);
      }
    },
  ), [documentId]);

  useEffect(() => {
    const channel = new BroadcastChannel(`pdf-editor-${documentId}`);
    syncChannel.current = channel;
    channel.onmessage = (event: MessageEvent<PdfEditState>) => {
      lastPersisted.current = JSON.stringify(event.data);
      editStateRef.current = event.data;
      const cleared = emptyUndoStack<PdfUndoSnapshot>();
      undoStackRef.current = cleared;
      setUndoStack(cleared);
      setEditState(event.data);
      setSavedState(structuredClone(event.data));
      setProperties(event.data.properties ?? emptyPdfEditState().properties ?? properties);
    };
    return () => { channel.close(); syncChannel.current = null; };
  }, [documentId]);

  useEffect(() => {
    if (!document || manualSave || JSON.stringify(editState) === lastPersisted.current) return;
    void saveQueue.enqueue(structuredClone(editState));
  }, [document, editState, manualSave, saveQueue]);

  useEffect(() => {
    if (saveStatus !== 'saved') return;
    const timer = window.setTimeout(() => setSaveStatus('idle'), 3000);
    return () => window.clearTimeout(timer);
  }, [saveStatus]);

  useEffect(() => {
    if (loading || !viewerRef.current) return;
    const observer = new ResizeObserver(([entry]) => setViewerWidth(entry.contentRect.width));
    observer.observe(viewerRef.current);
    return () => observer.disconnect();
  }, [loading]);

  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    void pdf.getPage(currentSourcePage).then((target) => {
      if (!cancelled) setNativePageWidth(target.getViewport({ scale: 1.25, rotation: (target.rotate + (editState.rotations[String(currentSourcePage)] ?? 0)) % 360 }).width);
    });
    return () => { cancelled = true; };
  }, [pdf, currentSourcePage, editState.rotations]);
  const effectiveZoom = toolsCollapsed && viewerWidth ? Math.min(zoom, Math.max(0.1, (viewerWidth - 48) / nativePageWidth)) : zoom;

  const finishEditing = async () => {
    if (!manualSave && JSON.stringify(editState) !== lastPersisted.current) {
      if (!await saveQueue.enqueue(structuredClone(editState))) return;
    }
    setEditing(false);
    setActiveKind(null);
    setEditingTextId(null);
    setCalcPlacement(false);
    setCalcPick(null);
  };

  const openEditorWindow = () => {
    if (!engagementId) return;
    const url = `${window.location.origin}/engagements/${engagementId}/pdf/${documentId}/window${simulateProtected ? '?protected=1' : ''}`;
    const newWindow = window.open('about:blank', '_blank', 'popup,width=1280,height=900');
    if (!newWindow) return;
    void (async () => {
      if (!manualSave && JSON.stringify(editState) !== lastPersisted.current) await saveQueue.enqueue(structuredClone(editState));
      newWindow.opener = null;
      newWindow.location.replace(url);
    })();
  };

  const logHistory = useCallback((entry: Parameters<typeof makeHistory>[0]) => {
    setEditState((current) => withHistory(current, entry));
  }, []);

  const commitUndoable = useCallback((updater: (current: PdfEditState) => PdfEditState) => {
    const current = editStateRef.current;
    const next = updater(current);
    if (next === current) return;
    const nextStack = pushUndo(undoStackRef.current, captureUndoSnapshot(current));
    undoStackRef.current = nextStack;
    editStateRef.current = next;
    setUndoStack(nextStack);
    setEditState(next);
  }, []);

  const handleUndo = useCallback(() => {
    const current = editStateRef.current;
    const result = popUndo(undoStackRef.current, captureUndoSnapshot(current));
    if (!result) return;
    const next = applyUndoSnapshot(current, result.state);
    undoStackRef.current = result.stack;
    editStateRef.current = next;
    setUndoStack(result.stack);
    setEditState(next);
    setEditingTextId(null);
  }, []);

  const handleRedo = useCallback(() => {
    const current = editStateRef.current;
    const result = popRedo(undoStackRef.current, captureUndoSnapshot(current));
    if (!result) return;
    const next = applyUndoSnapshot(current, result.state);
    undoStackRef.current = result.stack;
    editStateRef.current = next;
    setUndoStack(result.stack);
    setEditState(next);
    setEditingTextId(null);
  }, []);

  const updateAnnotation = useCallback((id: string, changes: Partial<PdfAnnotation>) => {
    commitUndoable((current) => {
      const target = current.annotations.find((item) => item.id === id);
      const next = { ...current, annotations: current.annotations.map((item) => (item.id === id ? { ...item, ...changes } : item)) };
      if (!target) return next;
      return withHistory(next, {
        kind: target.kind,
        title: `${changes.label ?? target.label ?? target.kind.replace('-', ' ')} updated`,
        page: target.page,
        color: changes.color ?? target.color,
        targetId: target.id,
      });
    });
  }, [commitUndoable]);

  const deleteAnnotation = useCallback((id: string) => {
    commitUndoable((current) => {
      const target = current.annotations.find((item) => item.id === id);
      const next = { ...current, annotations: current.annotations.filter((item) => item.id !== id) };
      if (!target) return next;
      return withHistory(next, {
        kind: target.kind,
        title: `${target.label || target.value || target.kind.replace('-', ' ')} deleted`,
        page: target.page,
        color: target.color,
      });
    });
  }, [commitUndoable]);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && key === 'y') {
        event.preventDefault();
        handleRedo();
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedAnnotationId && !editingTextId && !pendingAnnotation && !signatureDialog) {
        const selected = editStateRef.current.annotations.find((item) => item.id === selectedAnnotationId);
        if (selected && selected.kind !== 'comment') {
          event.preventDefault();
          deleteAnnotation(selected.id);
          setSelectedAnnotationId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteAnnotation, editing, editingTextId, handleRedo, handleUndo, pendingAnnotation, selectedAnnotationId, signatureDialog]);


  const addAnnotation = useCallback((annotation: PdfAnnotation) => {
    if (annotation.kind === 'comment') {
      const note: PdfAnnotation = {
        ...annotation,
        author: annotation.author ?? currentMentionUser.name,
        createdAt: annotation.createdAt ?? new Date().toISOString(),
        mentions: annotation.mentions ?? [],
        replies: annotation.replies ?? [],
      };
      commitUndoable((current) => withHistory({ ...current, annotations: [...current.annotations, note] }, { kind: 'comment', title: note.label || note.value || 'Comment added', page: note.page, color: note.color, targetId: note.id }));
      setSelectedAnnotationId(note.id);
      setActiveKind(null);
      return;
    }
    if (annotation.kind === 'text' || annotation.kind === 'callout') {
      const box: PdfAnnotation = {
        ...annotation,
        fillColor: annotation.fillColor ?? activeFillColor,
        textColor: annotation.textColor ?? activeTextColor,
        ...((annotation.noBorder ?? defaultStyleRef.current.noBorder) ? { noBorder: true } : {}),
        author: annotation.author ?? currentMentionUser.name,
        createdAt: annotation.createdAt ?? new Date().toISOString(),
      };
      commitUndoable((current) => withHistory({ ...current, annotations: [...current.annotations, box] }, { kind: box.kind, title: `${box.kind === 'callout' ? 'Callout' : 'Text box'} added`, page: box.page, color: box.color, targetId: box.id }));
      setSelectedAnnotationId(box.id);
      setEditingTextId(box.id);
      setActiveKind(null);
      return;
    }
    if (annotation.kind === 'signature') {
      if (!FEATURES.signatureAnnotation) return;
      setSignatureDialog({ annotation, isEdit: false });
      setActiveKind(null);
      return;
    }
    if (annotation.kind === 'redaction') {
      const stamped: PdfAnnotation = {
        ...annotation,
        author: annotation.author ?? currentMentionUser.name,
        createdAt: annotation.createdAt ?? new Date().toISOString(),
      };
      commitUndoable((current) => withHistory({ ...current, annotations: [...current.annotations, stamped] }, { kind: 'redaction', title: `Redaction added on page ${stamped.page}`, page: stamped.page, color: stamped.color, targetId: stamped.id }));
      setSelectedAnnotationId(stamped.id);
      setActiveKind(null);
      return;
    }
    const needsValue = (annotation.kind === 'link' || annotation.kind === 'trial-balance') && !annotation.label && !annotation.value;
    if (needsValue) {
      setPendingAnnotation(annotation);
      setPendingValue('');
      setSelectedTbCell(null);
      setActiveKind(null);
      return;
    }
    const stamped: PdfAnnotation = {
      ...annotation,
      ...((annotation.kind === 'rectangle' || annotation.kind === 'circle') && (annotation.fillColor ?? activeFillColor) ? { fillColor: annotation.fillColor ?? activeFillColor } : {}),
      author: annotation.author ?? currentMentionUser.name,
      createdAt: annotation.createdAt ?? new Date().toISOString(),
    };
    commitUndoable((current) => withHistory({ ...current, annotations: [...current.annotations, stamped] }, { kind: stamped.kind, title: stamped.label || stamped.value || `${stamped.kind.replace('-', ' ')} added`, page: stamped.page, color: stamped.color, targetId: stamped.id }));
  }, [activeFillColor, activeTextColor, commitUndoable]);

  const openTrialBalanceLink = async (annotation: PdfAnnotation) => {
    if (annotation.attachment) { setAttachmentPreview(annotation.attachment); return; }
    const link = resolveTrialBalanceLink(annotation, trialBalanceAccounts);
    if ((!link && !annotation.trialBalanceGeneral && !annotation.engagementLink) || !engagementId) return;
    if (!manualSave && JSON.stringify(editState) !== lastPersisted.current) {
      if (!await saveQueue.enqueue(structuredClone(editState))) return;
    }
    const targetPage = Math.max(1, visiblePages.indexOf(annotation.page) + 1);
    const returnPath = documentReturnPath(location.pathname, location.search, targetPage);
    if (annotation.engagementLink) {
      const target = engagementTargetPath(engagementId, annotation.engagementLink, returnPath);
      if (target) navigate(target);
      return;
    }
    const params = new URLSearchParams({ document: returnPath });
    if (link && !annotation.trialBalanceGeneral) { params.set('account', link.accountNo); params.set('column', link.column); }
    navigate(`/engagements/${engagementId}/trial-balance?${params}`);
  };

  const confirmTrialBalanceAccount = useCallback((account: TrialBalanceAccount, column: TrialBalanceColumn) => {
    if (!pendingAnnotation) return;
    const link = selectTrialBalanceAmount(account, column);
    if (!link) return;
    const label = trialBalanceLinkLabel(link);
    const annotation: PdfAnnotation = { ...pendingAnnotation, kind: 'trial-balance', color: '#2563eb', value: label, label, trialBalanceLink: link };
    commitUndoable((current) => {
      const exists = current.annotations.some((item) => item.id === annotation.id);
      const annotations = exists ? current.annotations.map((item) => item.id === annotation.id ? annotation : item) : [...current.annotations, annotation];
      return withHistory({ ...current, annotations }, { kind: annotation.kind, title: label, page: annotation.page, color: annotation.color, targetId: annotation.id });
    });
    setSelectedAnnotationId(annotation.id);
    setSelectedTbCell(`${account.accNo}:${column}`);
    setPendingAnnotation(null);
    setPendingValue('');
  }, [commitUndoable, pendingAnnotation]);

  const confirmStructuredLink = (fields: Partial<PdfAnnotation>, label: string) => {
    if (!pendingAnnotation) return;
    const isTb = !!fields.trialBalanceGeneral || !!fields.trialBalanceLink;
    const annotation: PdfAnnotation = {
      ...pendingAnnotation,
      ...fields,
      kind: isTb ? 'trial-balance' : 'link',
      color: isTb ? '#2563eb' : '#1C63A6',
      label,
      value: label,
    };
    commitUndoable((current) => withHistory({ ...current, annotations: [...current.annotations, annotation] }, { kind: annotation.kind, title: label, page: annotation.page, color: annotation.color, targetId: annotation.id }));
    setSelectedAnnotationId(annotation.id);
    setPendingAnnotation(null);
    setPendingValue('');
  };

  const confirmSignature = useCallback((draft: SignatureDraft) => {
    if (!signatureDialog) return;
    if (!signatureDialog.isEdit && !FEATURES.signatureAnnotation) return;
    const fields = buildSignatureAnnotationFields(draft);
    if (signatureDialog.isEdit) {
      updateAnnotation(signatureDialog.annotation.id, fields);
      setSelectedAnnotationId(signatureDialog.annotation.id);
      setSignatureDialog(null);
      return;
    }
    const annotation: PdfAnnotation = {
      ...signatureDialog.annotation,
      ...fields,
      author: currentMentionUser.name,
      createdAt: new Date().toISOString(),
    };
    commitUndoable((current) => withHistory({ ...current, annotations: [...current.annotations, annotation] }, { kind: 'signature', title: annotation.label ?? 'Signature', page: annotation.page, color: annotation.color, targetId: annotation.id }));
    setSignatureDialog(null);
    setSelectedAnnotationId(annotation.id);
  }, [commitUndoable, signatureDialog, updateAnnotation]);

  const confirmPendingAnnotation = useCallback(() => {
    const value = pendingValue.trim();
    if (!pendingAnnotation || !value) return;
    const annotation: PdfAnnotation = { ...pendingAnnotation, value, label: value };
    commitUndoable((current) => withHistory({ ...current, annotations: [...current.annotations, annotation] }, { kind: annotation.kind, title: annotation.label || annotation.value || `${annotation.kind.replace('-', ' ')} added`, page: annotation.page, color: annotation.color, targetId: annotation.id }));
    setPendingAnnotation(null);
    setPendingValue('');
    setSelectedAnnotationId(annotation.id);
  }, [commitUndoable, pendingAnnotation, pendingValue]);


  const handleImageFile = async (file: File) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Unable to read the image.'));
      reader.readAsDataURL(file);
    });
    if (replaceTargetId) {
      updateAnnotation(replaceTargetId, { value: dataUrl, label: file.name });
      setReplaceTargetId(null);
      toast.success('Image replaced.');
      return;
    }
    addAnnotation({
      id: crypto.randomUUID(), kind: 'image', page: currentSourcePage,
      x: 30, y: 30, width: 30, height: 20, color: '#000000', label: file.name, value: dataUrl,
    });
    toast.success('Image placed on this page.');
  };

  const goToMatch = useCallback((match: SearchMatch, index: number) => {
    setSearchIndex(index);
    const position = visiblePages.indexOf(match.page);
    setPage(Math.max(1, position + 1));
    setSearchHighlight({ id: `${match.id}-${Date.now()}`, page: match.page, x: match.x, y: match.y, width: match.width, height: match.height });
  }, [visiblePages]);

  const runSearch = useCallback(async () => {
    const query = search.trim();
    if (!pdf || !query) { setSearchResults([]); setSearchHighlight(null); return; }
    setSearching(true);
    try {
      const found: SearchMatch[] = [];
      const needle = query.toLowerCase();
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const target = await pdf.getPage(pageNumber);
        const viewport = target.getViewport({ scale: 1 });
        const content = await target.getTextContent();
        const pieces: { text: string; start: number; item: TextItemLike }[] = [];
        let joined = '';
        for (const raw of content.items) {
          if (!('str' in raw)) continue;
          const item = raw as unknown as TextItemLike;
          pieces.push({ text: item.str, start: joined.length, item });
          joined += `${item.str} `;
        }
        const haystack = joined.toLowerCase();
        let from = 0;
        for (;;) {
          const at = haystack.indexOf(needle, from);
          if (at === -1) break;
          from = at + needle.length;
          const piece = [...pieces].reverse().find((entry) => entry.start <= at);
          const transform = piece?.item.transform ?? [1, 0, 0, 1, 0, 0];
          const itemHeight = piece?.item.height || Math.hypot(transform[1], transform[3]) || 10;
          const itemWidth = piece?.item.width || itemHeight * needle.length * 0.5;
          found.push({
            id: `${pageNumber}-${at}`,
            page: pageNumber,
            snippet: pieces.filter((entry) => Math.abs(entry.item.transform[5] - transform[5]) <= Math.max(itemHeight * 0.6, 2)).map((entry) => entry.text).join(' ').trim(),
            x: Math.max(0, (transform[4] / viewport.width) * 100),
            y: Math.max(0, ((viewport.height - transform[5] - itemHeight) / viewport.height) * 100),
            width: Math.min(100, Math.max(1.5, (itemWidth / viewport.width) * 100)),
            height: Math.max(1, (itemHeight * 1.25 / viewport.height) * 100),
          });
        }
      }
      setSearchResults(found);
      setSearchIndex(0);
      setSearchHighlight(null);
      if (found[0]) goToMatch(found[0], 0);
    } finally { setSearching(false); }
  }, [goToMatch, pdf, search]);

  const jumpToMatch = useCallback((direction: 1 | -1) => {
    if (!searchResults.length) return;
    const next = (searchIndex + direction + searchResults.length) % searchResults.length;
    goToMatch(searchResults[next], next);
  }, [goToMatch, searchIndex, searchResults]);

  const extractPageText = useCallback(async (sourcePage = currentSourcePage) => {
    if (!pdf) return '';
    const content = await (await pdf.getPage(sourcePage)).getTextContent();
    return content.items.map((item) => 'str' in item ? item.str : '').join(' ').replace(/\s+/g, ' ').trim();
  }, [currentSourcePage, pdf]);

  const renderPageImage = useCallback(async (sourcePage: number) => {
    if (!pdf) return '';
    const target = await pdf.getPage(sourcePage);
    const viewport = target.getViewport({ scale: 1.35 });
    const canvas = window.document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const context = canvas.getContext('2d');
    if (!context) return '';
    await target.render({ canvas, canvasContext: context, viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.78);
  }, [pdf]);

  const scanDocumentImages = useCallback(async () => {
    if (!pdf) return;
    setScanningImages(true);
    try {
      const found: DocImage[] = [];
      for (const sourcePage of visiblePages) {
        const target = await pdf.getPage(sourcePage);
        const operators = await target.getOperatorList();
        const viewport = target.getViewport({ scale: 1 });
        let matrix = [1, 0, 0, 1, 0, 0];
        const stack: number[][] = [];
        const rects: { x: number; y: number; width: number; height: number }[] = [];
        operators.fnArray.forEach((fn, index) => {
          const args = operators.argsArray[index] as number[] | undefined;
          if (fn === pdfjs.OPS.save) { stack.push(matrix.slice()); return; }
          if (fn === pdfjs.OPS.restore) { matrix = stack.pop() ?? [1, 0, 0, 1, 0, 0]; return; }
          if (fn === pdfjs.OPS.transform && args) { matrix = multiply(matrix, args); return; }
          if (fn !== pdfjs.OPS.paintImageXObject && fn !== pdfjs.OPS.paintInlineImageXObject && fn !== pdfjs.OPS.paintImageMaskXObject) return;
          const w = Math.abs(matrix[0]);
          const h = Math.abs(matrix[3]);
          if (w < 4 || h < 4) return;
          const x0 = matrix[4] - (matrix[0] < 0 ? w : 0);
          const y0 = matrix[5] - (matrix[3] < 0 ? h : 0);
          const [vx1, vy1] = viewport.convertToViewportPoint(x0, y0);
          const [vx2, vy2] = viewport.convertToViewportPoint(x0 + w, y0 + h);
          const left = Math.min(vx1, vx2), top = Math.min(vy1, vy2);
          rects.push({
            x: (left / viewport.width) * 100,
            y: (top / viewport.height) * 100,
            width: (Math.abs(vx2 - vx1) / viewport.width) * 100,
            height: (Math.abs(vy2 - vy1) / viewport.height) * 100,
          });
        });
        if (!rects.length) continue;
        const scale = 1.5;
        const rendered = target.getViewport({ scale });
        const canvas = window.document.createElement('canvas');
        canvas.width = rendered.width;
        canvas.height = rendered.height;
        const context = canvas.getContext('2d');
        if (!context) continue;
        await target.render({ canvas, canvasContext: context, viewport: rendered }).promise;
        rects.forEach((rect, index) => {
          const sx = (rect.x / 100) * canvas.width;
          const sy = (rect.y / 100) * canvas.height;
          const sw = Math.max(1, (rect.width / 100) * canvas.width);
          const sh = Math.max(1, (rect.height / 100) * canvas.height);
          const crop = window.document.createElement('canvas');
          crop.width = Math.min(160, Math.round(sw));
          crop.height = Math.max(1, Math.round((sh / sw) * Math.min(160, Math.round(sw))));
          const cropContext = crop.getContext('2d');
          cropContext?.drawImage(canvas, sx, sy, sw, sh, 0, 0, crop.width, crop.height);
          found.push({
            id: `img-${sourcePage}-${index}`, page: sourcePage, index: index + 1,
            ...rect,
            pixelWidth: Math.round(sw / scale), pixelHeight: Math.round(sh / scale),
            thumb: cropContext ? crop.toDataURL('image/jpeg', 0.7) : '',
          });
        });
      }
      setDocImages(found);
    } catch {
      setDocImages([]);
    } finally { setScanningImages(false); }
  }, [pdf, visiblePages]);

  useEffect(() => {
    if (activePanel !== 'images' || !pdf) return;
    if (docImages.length || scanningImages) return;
    void scanDocumentImages();
  }, [activePanel, docImages.length, pdf, scanDocumentImages, scanningImages]);

  const goToImage = useCallback((item: DocImage) => {
    const position = visiblePages.indexOf(item.page);
    setPage(Math.max(1, position + 1));
    setSearchHighlight({ id: `${item.id}-${Date.now()}`, page: item.page, x: item.x, y: item.y, width: item.width, height: item.height });
  }, [visiblePages]);


  const runOcr = useCallback(async () => {
    if (!pdf) return;
    setOcrRunning(true);
    try {
      const extracted: Record<string, string> = {};
      const { supabase } = await import('@/integrations/supabase/client');
      for (const sourcePage of visiblePages) {
        const embeddedText = await extractPageText(sourcePage);
        if (embeddedText) {
          extracted[String(sourcePage)] = embeddedText;
          continue;
        }
        const pageImage = await renderPageImage(sourcePage);
        const { data, error: invokeError } = await supabase.functions.invoke('pdf-ask-luka', { body: { action: 'ocr', pageImage, documentName: document?.name, pageNumber: sourcePage } });
        if (invokeError) throw invokeError;
        if (data?.error) throw new Error(data.error);
        extracted[String(sourcePage)] = data?.result ?? '';
      }
      setEditState((current) => ({ ...current, ocrText: { ...(current.ocrText ?? {}), ...extracted } }));
      toast.success(`Made ${visiblePages.length} page${visiblePages.length === 1 ? '' : 's'} searchable.`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Unable to recognize document text.');
    } finally { setOcrRunning(false); }
  }, [document?.name, extractPageText, pdf, renderPageImage, visiblePages]);

  const calculationResult = useMemo(() => {
    const rows = calcRows.filter((row, index) => index === 0 || row.value.trim() !== '');
    if (rows.length === 0) return 0;
    // Multiplication and division bind tighter than addition and subtraction.
    const terms: number[] = [Number(rows[0].value) || 0];
    if (rows[0].operator === '-') terms[0] = -terms[0];
    for (let index = 1; index < rows.length; index += 1) {
      const value = Number(rows[index].value) || 0;
      const operator = rows[index].operator;
      if (operator === '×') terms[terms.length - 1] *= value;
      else if (operator === '÷') terms[terms.length - 1] = value === 0 ? terms[terms.length - 1] : terms[terms.length - 1] / value;
      else terms.push(operator === '-' ? -value : value);
    }
    const total = terms.reduce((sum, term) => sum + term, 0);
    return Number.isFinite(total) ? Math.round(total * 100) / 100 : 0;
  }, [calcRows]);
  const effectiveCalcResult = calcResultOverride ?? calculationResult;

  const resetCalculator = useCallback(() => {
    setCalcDescError(false);
    setEditingCalcId(null);
    setCalcPreviewInitialScale(1);
    setShowCalcHeader(true);
    setCalcPlacement(false);
    setCalcTitle('');
    setCalcRows([emptyCalcRow()]);
    setCalcPick(null);
    setCalcCompare(null);
    setCalcResultOverride(null);
    setCalcResultDraft(null);
    setCalcResultLabel('Result');
    setCalcDifferenceLabel('Difference');
    setCalcShowResult(true);
    setCalcShowCompare(true);
    setCalcShowDifference(true);
    setCalcIncludeCompare(true);
    setCalcIncludeDifference(true);
    setCalcHover(null);
  }, []);

  const startEditCalculation = useCallback((calculation: PdfCalculation) => {
    setCalcPreviewInitialScale(editState.annotations.find((item) => item.id === calculation.id)?.stampScale ?? 1);
    setEditingCalcId(calculation.id);
    setCalcPlacement(false);
    setShowCalcHeader(true);
    setCalcTitle(calculation.title === 'Calculation' ? '' : calculation.title);
    setCalcColor(calculation.color);
    setCalcRows(calculation.values.map((value, index) => ({
      value: String(value),
      operator: calculation.operators?.[index] ?? '+',
      comment: calculation.comments?.[index] ?? '',
      source: calculation.sources?.[index] ?? null,
      visible: calculation.visibleLines?.[index] ?? calculation.style !== 'result',
    })));
    setCalcCompare(calculation.compareTo === null || calculation.compareTo === undefined ? null : { value: calculation.compareTo, label: calculation.compareLabel ?? '', source: calculation.compareSource ?? null });
    setCalcResultOverride(calculation.resultOverride ?? null);
    setCalcResultDraft(null);
    setCalcResultLabel(resolveCalcLabel(calculation.resultLabel, 'Result'));
    setCalcDifferenceLabel(resolveCalcLabel(calculation.differenceLabel, 'Difference'));
    setCalcShowResult(calculation.showResult ?? true);
    setCalcShowCompare(calculation.showCompare ?? true);
    setCalcShowDifference(calculation.showDifference ?? true);
    setCalcIncludeCompare(calculation.includeCompare ?? true);
    setCalcIncludeDifference(calculation.includeDifference ?? true);
    setCalcPick(null);
  }, [editState.annotations]);

  const handlePickValue = useCallback(({ value, label, source }: { value: number; label: string; source: PdfCalcSource }) => {
    if (!calcPick) return;
    if (calcPick.target === 'compare') { setCalcCompare({ value, label, source }); setCalcIncludeCompare(true); setCalcIncludeDifference(true); setCalcShowCompare(true); setCalcShowDifference(true); }
    else setCalcRows((current) => current.map((row, index) => index === calcPick.index ? { ...row, value: String(value), source, comment: row.comment.trim() ? row.comment : label } : row));
    setCalcPick(null);
    setCalcHover(null);
    setSearchHighlight(null);
  }, [calcPick]);

  const armCalcPlacement = useCallback(() => {
    if (!calcPlacement && calcRows.some((row, index) => (index === 0 || row.value.trim() !== '') && !row.comment.trim())) { setCalcDescError(true); return; }
    setCalcDescError(false);
    if (editingCalcId) {
      const title = calcTitle.trim() || 'Calculation';
      const rows = calcRows.filter((row, index) => index === 0 || row.value.trim() !== '');
      commitUndoable((current) => withHistory({
        ...current,
        calculations: (current.calculations ?? []).map((item) => item.id === editingCalcId ? { ...item, title, values: rows.map((row) => Number(row.value) || 0), operators: rows.map((row) => row.operator), comments: rows.map((row) => row.comment), sources: rows.map((row) => row.source ?? null), compareTo: calcCompare?.value ?? null, compareSource: calcCompare?.source ?? null, compareLabel: calcCompare?.label, resultLabel: calcResultLabel.trim() || undefined, differenceLabel: calcDifferenceLabel.trim() || undefined, resultOverride: calcResultOverride, visibleLines: rows.map((row) => row.visible !== false), showResult: calcShowResult, showCompare: calcIncludeCompare && calcShowCompare, showDifference: calcIncludeDifference && calcShowDifference, includeCompare: calcIncludeCompare, includeDifference: calcIncludeDifference, style: 'full', result: effectiveCalcResult, color: calcColor } : item),
        annotations: current.annotations.map((item) => item.id === editingCalcId ? { ...item, color: calcColor, label: `${title}: ${effectiveCalcResult}`, stampScale: calcPreviewSize.current.scale, width: item.width * calcPreviewSize.current.scale / (item.stampScale ?? 1), height: item.height * calcPreviewSize.current.scale / (item.stampScale ?? 1) } : item),
      }, { kind: 'calculation', title: `${title} updated`, page: currentSourcePage, color: calcColor, targetId: editingCalcId }));
      toast.success('Calculation updated.');
      resetCalculator();
      return;
    }
    if (calcPlacement) { setCalcPlacement(false); return; }
    setActiveKind(null);
    setCalcPlacement(true);
  }, [calcColor, calcPlacement, calcRows, calcTitle, calcCompare, calcResultLabel, calcDifferenceLabel, calcResultOverride, calcShowResult, calcShowCompare, calcShowDifference, calcIncludeCompare, calcIncludeDifference, commitUndoable, effectiveCalcResult, currentSourcePage, editingCalcId, resetCalculator]);

  const placeCalculation = useCallback((pageNumber: number, x: number, y: number) => {
    const title = calcTitle.trim() || 'Calculation';
    const rows = calcRows.filter((row, index) => index === 0 || row.value.trim() !== '');
    const previewSize = { ...calcPreviewSize.current };
    const pageBounds = window.document.querySelector(`[data-pdf-page="${pageNumber}"]`)?.getBoundingClientRect();
    const calculation: PdfCalculation = {
      id: crypto.randomUUID(),
      page: pageNumber,
      title,
      values: rows.map((row) => Number(row.value) || 0),
      operators: rows.map((row) => row.operator),
      comments: rows.map((row) => row.comment),
      result: effectiveCalcResult,
      color: calcColor,
      sources: rows.map((row) => row.source ?? null),
      compareTo: calcCompare?.value ?? null,
      compareSource: calcCompare?.source ?? null,
      compareLabel: calcCompare?.label, resultLabel: calcResultLabel.trim() || undefined, differenceLabel: calcDifferenceLabel.trim() || undefined, resultOverride: calcResultOverride, visibleLines: rows.map((row) => row.visible !== false), showResult: calcShowResult, showCompare: calcIncludeCompare && calcShowCompare, showDifference: calcIncludeDifference && calcShowDifference, includeCompare: calcIncludeCompare, includeDifference: calcIncludeDifference, style: 'full',
      author: currentMentionUser.name,
      createdAt: new Date().toISOString(),
    };
    commitUndoable((current) => withHistory({
      ...current,
      calculations: [...(current.calculations ?? []), calculation],
      annotations: [...current.annotations, { id: calculation.id, kind: 'calculation', page: pageNumber, x, y, stampScale: previewSize.scale, width: pageBounds ? previewSize.width * zoom / pageBounds.width * 100 : 25, height: pageBounds ? previewSize.height * zoom / pageBounds.height * 100 : 6, color: calcColor, label: `${title}: ${effectiveCalcResult}` }],
    }, { kind: 'calculation', title: `${title} placed on page ${pageNumber}`, page: pageNumber, color: calcColor, targetId: calculation.id }));
    toast.success(`Placed on page ${pageNumber}.`);
    resetCalculator();
  }, [calcColor, calcRows, calcTitle, calcCompare, calcResultLabel, calcDifferenceLabel, calcResultOverride, calcShowResult, calcShowCompare, calcShowDifference, calcIncludeCompare, calcIncludeDifference, commitUndoable, effectiveCalcResult, resetCalculator, zoom]);

  const askLuka = useCallback(async (question: string) => {
    const prompt = question.trim();
    if (!prompt) return;
    setLukaQuestion(prompt);
    setLukaLoading(true);
    setLukaAnswer('');
    try {
      const pageText = editState.ocrText?.[String(currentSourcePage)] || await extractPageText();
      const { data, error: invokeError } = await import('@/integrations/supabase/client').then(({ supabase }) => supabase.functions.invoke('pdf-ask-luka', { body: { question: prompt, pageText, documentName: document?.name, pageNumber: page } }));
      if (invokeError) throw invokeError;
      if (data?.error) throw new Error(data.error);
      setLukaAnswer(data?.result ?? 'No answer was returned.');
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Ask Luka could not answer this question.');
    } finally { setLukaLoading(false); }
  }, [currentSourcePage, document?.name, editState.ocrText, extractPageText, page]);

  const createSavedBytes = async () => {
    if (!sourceBytes) throw new Error('The source PDF is unavailable.');
    const scriptFontCache = new Map<string, Awaited<ReturnType<typeof PDFDocument.prototype.embedFont>>>();
    const exportWatermarks = getEditStateWatermarks(editState, visiblePages.length ? visiblePages : undefined);
    return exportPdfBytes({
      sourceBytes,
      editState: { ...editState, properties: editState.properties ?? properties },
      pageBounds: async (sourcePage) => {
        if (!pdf) throw new Error('The PDF is not ready for export.');
        return (await pdf.getPage(sourcePage)).view;
      },
      renderPage: async ({ output, copiedPage, sourcePage, fonts }) => {
      const { font, fontRegular, fontItalic, fontBoldItalic, fontTimesItalic } = fonts;
      const { width, height } = copiedPage.getSize();
      drawPageWatermarkToPdf({ copiedPage, sourcePage, watermarks: exportWatermarks, font });

      const items = editState.annotations.filter((item) => item.page === sourcePage);
      for (const item of items) {
        const x = width * item.x / 100;
        const y = height - (height * (item.y + item.height) / 100);
        const boxWidth = width * item.width / 100;
        const boxHeight = height * item.height / 100;
        const color = hexToRgb(item.color || '#111827');
        if (item.kind === 'redaction') {
          copiedPage.drawRectangle({ x, y, width: boxWidth, height: boxHeight, color: rgb(0, 0, 0) });
        } else if (item.kind === 'highlight') {
          copiedPage.drawRectangle({ x, y, width: boxWidth, height: boxHeight, color, opacity: 0.35 });
        } else if (item.kind === 'rectangle') {
          copiedPage.drawRectangle({ x, y, width: boxWidth, height: boxHeight, borderColor: color, borderWidth: 1.5, ...(item.fillColor ? { color: hexToRgb(item.fillColor) } : {}) });
        } else if (item.kind === 'circle') {
          copiedPage.drawEllipse({ x: x + boxWidth / 2, y: y + boxHeight / 2, xScale: boxWidth / 2, yScale: boxHeight / 2, borderColor: color, borderWidth: 1.5, ...(item.fillColor ? { color: hexToRgb(item.fillColor) } : {}) });
        } else if (item.kind === 'underline') {
          copiedPage.drawLine({ start: { x, y }, end: { x: x + boxWidth, y }, color, thickness: 1.5 });
        } else if (item.kind === 'squiggly') {
          for (let step = 0; step < boxWidth; step += 3) copiedPage.drawLine({ start: { x: x + step, y: y + (Math.floor(step / 3) % 2 ? 2 : 0) }, end: { x: x + Math.min(step + 3, boxWidth), y: y + (Math.floor(step / 3) % 2 ? 0 : 2) }, color, thickness: 1 });
        } else if (item.kind === 'callout' || item.kind === 'text') {
          drawRichTextBoxToPdf({
            page: copiedPage,
            item,
            x,
            y,
            boxWidth,
            boxHeight,
            fontRegular,
            fontBold: font,
            fontItalic,
            fontBoldItalic,
          });
        } else if (item.kind === 'signature') {
          await drawSignatureStampToPdf({
            output,
            page: copiedPage,
            item,
            x,
            y,
            boxWidth,
            boxHeight,
            fontRegular,
            fontMedium: font,
            fontItalicFallback: fontTimesItalic,
            scriptFontCache,
            onWarning: (message) => toast.warning(message),
          });
        } else if (item.kind === 'strikeout') {
          const regions = item.regions ?? [{ x: item.x, y: item.y, width: item.width, height: item.height }];
          for (const region of regions) copiedPage.drawLine({ start: { x: width * region.x / 100, y: height - height * (region.y + region.height / 2) / 100 }, end: { x: width * (region.x + region.width) / 100, y: height - height * (region.y + region.height / 2) / 100 }, color, thickness: 1.5 });
        } else if (item.kind === 'arrow') {
          copiedPage.drawLine({ start: { x, y: y + boxHeight }, end: { x: x + boxWidth, y }, color, thickness: 1.5 });
        } else if (item.kind === 'freehand' && item.points?.length) {
          for (let point = 1; point < item.points.length; point += 1) {
            const from = item.points[point - 1];
            const to = item.points[point];
            copiedPage.drawLine({
              start: { x: width * from.x / 100, y: height - height * from.y / 100 },
              end: { x: width * to.x / 100, y: height - height * to.y / 100 },
              color, thickness: 1.5,
            });
          }
        } else if (isCalculationAnnotation(item, editState.calculations)) {
          const calculation = resolveCalculation(item, editState.calculations);
          const resultOnly = calculation.style === 'result';
          const lines: { label: string; amount?: number }[] = [];
          if (calculation.title.trim() && calculation.title !== 'Calculation') lines.push({ label: calculation.title });
          calculation.values.forEach((value, rowIndex) => {
            if (!resultOnly && calculation.visibleLines?.[rowIndex] !== false) lines.push({ label: `${rowIndex > 0 ? `${OP_LABEL[calculation.operators?.[rowIndex] ?? '+']} ` : ''}${calculation.comments?.[rowIndex] ?? ''}`, amount: value });
          });
          if (resultOnly || calculation.showResult !== false) lines.push({ label: resolveCalcLabel(calculation.resultLabel, 'Result'), amount: calculation.result });
          if (!resultOnly && calculation.compareTo != null) {
            if (calculation.includeCompare !== false && calculation.showCompare) lines.push({ label: calculation.compareLabel ?? '', amount: calculation.compareTo });
            if (calculation.includeDifference !== false && calculation.showDifference) lines.push({ label: resolveCalcLabel(calculation.differenceLabel, 'Difference'), amount: tieStatus(calculation.result, calculation.compareTo)?.difference ?? 0 });
          }
          // Match the native stamp's compact scale; selections affect output only, never arithmetic.
          const safeText = (text: string) => text.replace(/−/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
          const stampScale = item.stampScale ?? 1;
          const stampSize = 8 * stampScale;
          const lineHeight = 11 * stampScale;
          const padding = 6 * stampScale;
          const wrappedLines = lines.map((line) => {
            const wrapped: string[] = [];
            let current = '';
            for (const word of safeText(line.label).split(/\s+/)) {
              const candidate = current ? `${current} ${word}` : word;
              if (font.widthOfTextAtSize(candidate, stampSize) <= 192 * stampScale) { current = candidate; continue; }
              if (current) wrapped.push(current);
              current = '';
              for (const character of word) {
                if (current && font.widthOfTextAtSize(current + character, stampSize) > 192 * stampScale) { wrapped.push(current); current = ''; }
                current += character;
              }
            }
            wrapped.push(current);
            return { ...line, wrapped };
          });
          const labelWidth = Math.max(0, ...wrappedLines.flatMap((line) => line.wrapped.map((text) => font.widthOfTextAtSize(text, stampSize))));
          const valueWidth = Math.max(0, ...lines.map((line) => line.amount == null ? 0 : font.widthOfTextAtSize(formatAmount(line.amount), stampSize)));
          const stampWidth = Math.max(96 * stampScale, labelWidth + (valueWidth ? valueWidth + 12 * stampScale : 0) + padding * 2);
          const stampHeight = Math.max(12 * stampScale, wrappedLines.reduce((count, line) => count + line.wrapped.length, 0) * lineHeight + 8 * stampScale);
          const top = height - height * item.y / 100;
          copiedPage.drawRectangle({ x, y: top - stampHeight, width: stampWidth, height: stampHeight, borderColor: color, borderWidth: 0.8 * stampScale, color: rgb(1, 1, 1) });
          let rowOffset = 0;
          wrappedLines.forEach((line) => {
            const baseline = top - 12 * stampScale - rowOffset * lineHeight;
            line.wrapped.forEach((text, index) => copiedPage.drawText(text, { x: x + padding, y: baseline - index * lineHeight, size: stampSize, font, color }));
            rowOffset += line.wrapped.length;
            if (line.amount != null) {
              const amount = formatAmount(line.amount);
              copiedPage.drawText(amount, { x: x + stampWidth - padding - font.widthOfTextAtSize(amount, stampSize), y: baseline, size: stampSize, font, color });
            }
          });
        } else if ((item.kind === 'comment' || item.kind === 'link' || item.kind === 'trial-balance') && (item.label || item.value)) {
          copiedPage.drawText(String(item.label ?? item.value), { x, y: y + boxHeight / 2, size: 10, font, color });
        } else if (item.kind === 'image' && item.value) {
          try {
            const bytes = Uint8Array.from(atob(item.value.split(',')[1] ?? ''), (character) => character.charCodeAt(0));
            const embedded = item.value.includes('image/png') ? await output.embedPng(bytes) : await output.embedJpg(bytes);
            copiedPage.drawImage(embedded, { x, y, width: boxWidth, height: boxHeight });
          } catch {
            toast.warning(`Skipped a broken image on page ${sourcePage}.`);
          }
        }
      }
      },
    });
  };

  const handleSave = async () => {
    if (!document) return;
    setSaving(true);
    try {
      const bytes = await createSavedBytes();
      const nextState: PdfEditState = withHistory({ ...editState, passwords: { user: userPassword, owner: ownerPassword } }, { kind: 'version', title: `Version ${document.current_version + 1} saved` });
      const saved = await savePdfVersion(document, bytes, nextState);
      setDocument(saved);
      setSourceBytes(bytes);
      setSavedState(structuredClone(nextState));
      lastPersisted.current = JSON.stringify(nextState);
      setEditState(nextState);
      syncChannel.current?.postMessage(nextState);
      if (!popout) setEditing(false);
      setActiveKind(null);
      toast.success(`Saved PDF version ${saved.current_version}`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Unable to save the PDF.');
    } finally { setSaving(false); }
  };

  const handleDeleteDocument = async () => {
    if (!document || deleting) return;
    setDeleting(true);
    try {
      await deletePdfDocument(document);
      toast.success('PDF deleted.');
      if (engagementId) navigate(`/engagements/${engagementId}`);
      else navigate(-1);
    } catch (reason) {
      console.error('PDF delete failed:', reason);
      toast.error(reason instanceof Error ? reason.message : 'Unable to delete this PDF.');
      setDeleting(false);
    }
  };

  const downloadPdf = async () => {
    try {
    const bytes = await createSavedBytes();
    if (!bytes || !document) return;
    const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: 'application/pdf' }));
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = document.name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Unable to download this PDF.');
    }
  };

  const targetPositions = () => (selectedPages.length ? [...selectedPages].sort((a, b) => a - b) : [page - 1]);

  const togglePageSelection = (index: number) =>
    setSelectedPages((current) => (current.includes(index) ? current.filter((value) => value !== index) : [...current, index]));

  const deletePages = () => {
    const targets = targetPositions();
    if (targets.length >= visiblePages.length) return toast.error('A PDF must keep at least one page.');
    setEditState((current) => withHistory({ ...current, pageOrder: current.pageOrder.filter((_, index) => !targets.includes(index)) }, { kind: 'page', title: `Removed ${targets.length} page${targets.length === 1 ? '' : 's'}`, page: targets[0] + 1 }));
    setSelectedPages([]);
    setPage((current) => Math.max(1, Math.min(current, visiblePages.length - targets.length)));
    toast.success(`Removed ${targets.length} page${targets.length === 1 ? '' : 's'}.`);
  };

  const duplicatePages = () => {
    const targets = targetPositions();
    setEditState((current) => {
      const next: number[] = [];
      current.pageOrder.forEach((sourcePage, index) => {
        next.push(sourcePage);
        if (targets.includes(index)) next.push(sourcePage);
      });
      return withHistory({ ...current, pageOrder: next }, { kind: 'page', title: `Duplicated ${targets.length} page${targets.length === 1 ? '' : 's'}`, page: targets[0] + 1 });
    });
    setSelectedPages([]);
    toast.success(`Duplicated ${targets.length} page${targets.length === 1 ? '' : 's'}.`);
  };

  const rotatePages = (direction: 1 | -1) => {
    const targets = targetPositions();
    setEditState((current) => {
      const rotations = { ...current.rotations };
      targets.forEach((index) => {
        const sourcePage = String(current.pageOrder[index]);
        rotations[sourcePage] = (((rotations[sourcePage] ?? 0) + direction * 90) % 360 + 360) % 360;
      });
      return withHistory({ ...current, rotations }, { kind: 'page', title: `Rotated ${targets.length} page${targets.length === 1 ? '' : 's'} ${direction === 1 ? 'right' : 'left'}`, page: targets[0] + 1 });
    });
  };

  const movePages = (direction: 1 | -1) => {
    const targets = targetPositions();
    setEditState((current) => {
      const order = [...current.pageOrder];
      const moved = direction === -1 ? targets : [...targets].reverse();
      const nextSelection: number[] = [];
      for (const index of moved) {
        const destination = index + direction;
        if (destination < 0 || destination >= order.length || targets.includes(destination)) {
          nextSelection.push(index);
          continue;
        }
        [order[index], order[destination]] = [order[destination], order[index]];
        nextSelection.push(destination);
      }
      setSelectedPages(selectedPages.length ? nextSelection : []);
      if (!selectedPages.length) setPage(Math.min(order.length, Math.max(1, page + direction)));
      return { ...current, pageOrder: order };
    });
  };

  const panelContent = useMemo(() => {
    if (activePanel === 'pages') return (
      <div className="space-y-3">
        <div className="sticky -top-3 z-10 -mx-3 space-y-2 border-b border-border bg-card px-3 pb-2 pt-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-foreground">{visiblePages.length} pages{selectedPages.length ? ` · ${selectedPages.length} selected` : ''}</p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelectedPages(selectedPages.length === visiblePages.length ? [] : visiblePages.map((_, index) => index))}
            >
              {selectedPages.length === visiblePages.length ? 'Clear' : 'Select all'}
            </Button>
          </div>
          <div className="flex items-center gap-1">
            {([
              { label: 'Move up', icon: ArrowUp, action: () => movePages(-1) },
              { label: 'Move down', icon: ArrowDown, action: () => movePages(1) },
              { label: 'Rotate left', icon: RotateCcw, action: () => rotatePages(-1) },
              { label: 'Rotate right', icon: RotateCw, action: () => rotatePages(1) },
              { label: 'Duplicate', icon: Copy, action: duplicatePages },
              { label: 'Delete', icon: Trash2, action: deletePages },
            ]).map(({ label, icon: Icon, action }) => (
              <Tooltip key={label}>
                <TooltipTrigger asChild>
                  <Button variant="secondary" size="icon-sm" onClick={action} aria-label={label}><Icon /></Button>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-foreground">{selectedPages.length ? `${selectedPages.length} selected` : 'Actions apply to the current page unless pages are selected.'}</p>
        <div className="grid grid-cols-2 gap-2">
          {visiblePages.map((sourcePage, index) => pdf && (
            <Thumbnail
              key={`${sourcePage}-${index}`}
              pdf={pdf}
              pageNumber={sourcePage}
              label={index + 1}
              rotation={editState.rotations[String(sourcePage)] ?? 0}
              active={page === index + 1}
              selected={selectedPages.includes(index)}
              onToggleSelect={() => togglePageSelection(index)}
              onClick={() => setPage(index + 1)}
            />
          ))}
        </div>
      </div>
    );
    if (activePanel === 'search') return (
      <div className="space-y-3">
        <div className="relative">
          {searching
            ? <Loader2 className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-primary" />
            : <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground" />}
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && void runSearch()}
            placeholder="Search document text…"
            className="pl-8 pr-8"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-foreground"
              onClick={() => { setSearch(''); setSearchResults([]); setSearchHighlight(null); }}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex items-center justify-between">
          <p className="text-xs text-foreground">{search ? `${searchResults.length ? searchIndex + 1 : 0} of ${searchResults.length}` : 'Search the document text to see matches here.'}</p>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" disabled={!searchResults.length} onClick={() => jumpToMatch(-1)} aria-label="Previous match"><ChevronUp /></Button>
            <Button variant="ghost" size="icon-sm" disabled={!searchResults.length} onClick={() => jumpToMatch(1)} aria-label="Next match"><ChevronDown /></Button>
          </div>
        </div>
        <div className="space-y-2">
          {searchResults.map((result, index) => (
            <button
              key={result.id}
              type="button"
              onClick={() => goToMatch(result, index)}
              className={cn(
                'w-full rounded-[8px] border bg-background p-2 text-left',
                index === searchIndex ? 'border-primary bg-primary/5' : 'border-border',
              )}
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground"><FileText className="h-3.5 w-3.5" />Page {result.page}</span>
              <span className="mt-1 block text-[11px] leading-snug text-foreground">{result.snippet}</span>
            </button>
          ))}
          {!!search && !searchResults.length && !searching && <p className="text-xs text-foreground">No matches found.</p>}
        </div>
      </div>
    );
    if (activePanel === 'images') return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-foreground">IMAGES IN DOCUMENT</p>
          <Button variant="ghost" size="sm" onClick={() => void scanDocumentImages()} disabled={scanningImages}>{scanningImages ? <Loader2 className="animate-spin" /> : <RotateCw />}Rescan</Button>
        </div>
        <p className="text-xs text-foreground">{scanningImages ? 'Scanning all pages…' : docImages.length ? `${docImages.length} image${docImages.length === 1 ? '' : 's'} found across ${new Set(docImages.map((item) => item.page)).size} page${new Set(docImages.map((item) => item.page)).size === 1 ? '' : 's'}.` : 'No images detected in this document.'}</p>
        <div className="space-y-2">
          {docImages.map((item) => (
            <div key={item.id} className="flex items-center gap-2 rounded-[8px] border border-border bg-background p-2">
              <button type="button" onClick={() => goToImage(item)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                {item.thumb ? <img src={item.thumb} alt={`Image ${item.index} on page ${item.page}`} className="h-10 w-12 shrink-0 rounded-[6px] border border-border object-cover" /> : <div className="h-10 w-12 shrink-0 rounded-[6px] border border-border bg-muted" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">Page {item.page} · Image {item.index}</span>
                  <span className="block truncate text-[11px] text-foreground">{item.pixelWidth}×{item.pixelHeight} pt</span>
                </span>
              </button>
              <Button variant="secondary" size="sm" onClick={() => { setReplaceTargetId(null); imageInputRef.current?.click(); }}>Replace</Button>
            </div>
          ))}
        </div>

        <div className="border-t border-border pt-3 space-y-2">
          <p className="text-xs font-semibold text-foreground">PLACED IMAGES</p>
          {editState.annotations.filter((item) => item.kind === 'image' && item.page === currentSourcePage).map((item) => (
            <div key={item.id} className="flex items-center gap-2 rounded-[8px] border border-border bg-background px-2 py-2">
              <span className="flex-1 truncate text-xs text-foreground">{item.label ?? 'Image'}</span>
              <Button variant="secondary" size="sm" onClick={() => { setReplaceTargetId(item.id); imageInputRef.current?.click(); }}>Replace</Button>
              <Button variant="ghost" size="icon-sm" onClick={() => deleteAnnotation(item.id)} aria-label="Delete image"><Trash2 /></Button>
            </div>
          ))}
          <Button className="w-full" variant="secondary" onClick={() => { setReplaceTargetId(null); imageInputRef.current?.click(); }}><Image />Insert image</Button>
        </div>
      </div>
    );
    if (activePanel === 'annotations') {
      const selectedStyleAnnotation = editState.annotations.find(
        (item) => item.id === selectedAnnotationId && !['comment', 'link', 'trial-balance', 'image', 'calculation', 'redaction'].includes(item.kind),
      );
      const shownBorderColor = selectedStyleAnnotation?.color;
      const shownFillColor = selectedStyleAnnotation?.fillColor;
      // Text box and callout colours live in the toolbar above the text, so the panel only points there.
      const selectedIsRichBox = selectedStyleAnnotation?.kind === 'text' || selectedStyleAnnotation?.kind === 'callout';
      return (
      <div className="space-y-3">
        <div className="pdf-annotation-grid grid grid-cols-4 gap-2">{ANNOTATION_TOOLS.filter(({ kind }) => kind !== 'signature' || FEATURES.signatureAnnotation).map(({ kind, label, icon: Icon }) => <Tooltip key={kind}><TooltipTrigger asChild><Button variant={(kind === 'select' ? activeKind === null : activeKind === kind) ? 'default' : 'secondary'} aria-pressed={kind === 'select' ? activeKind === null : activeKind === kind} onClick={() => setActiveKind(kind === 'select' ? null : kind as PdfAnnotationKind)} aria-label={label}><Icon /><span className="pdf-annotation-label">{label}</span></Button></TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip>)}</div>
        {selectedStyleAnnotation && selectedIsRichBox && (
          <p className="rounded-[8px] bg-muted/40 px-2.5 py-2 text-xs text-foreground">Double-click the {selectedStyleAnnotation.kind === 'callout' ? 'callout' : 'text box'} to change its text colour, highlight, fill and border.</p>
        )}
        {selectedStyleAnnotation && !selectedIsRichBox && <div role="group" aria-label="Selected annotation colours" className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-xs text-foreground">Border</span>
            <div className="flex flex-wrap gap-1.5">{COLORS.map((color) => <button key={color} type="button" aria-label={`Colour ${color}`} onClick={() => { if (selectedStyleAnnotation) { updateAnnotation(selectedStyleAnnotation.id, { color }); } }} className={cn('h-5 w-5 rounded-[6px] border', shownBorderColor === color ? 'border-primary ring-2 ring-primary/40' : 'border-border')} style={{ backgroundColor: color }} />)}</div>
          </div>
          {['rectangle', 'circle'].includes(selectedStyleAnnotation.kind) && <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-xs text-foreground">Fill</span>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" aria-label="No fill" title="No fill" onClick={() => { if (selectedStyleAnnotation && (selectedStyleAnnotation.kind === 'text' || selectedStyleAnnotation.kind === 'callout' || selectedStyleAnnotation.kind === 'rectangle' || selectedStyleAnnotation.kind === 'circle')) { updateAnnotation(selectedStyleAnnotation.id, { fillColor: undefined }); } }} className={cn('flex h-5 w-5 items-center justify-center rounded-[6px] border bg-background text-foreground', !shownFillColor ? 'border-primary ring-2 ring-primary/40' : 'border-border')}><Ban className="h-3.5 w-3.5" /></button>
              {['#ffffff', ...COLORS].map((color) => <button key={color} type="button" aria-label={`Fill colour ${color}`} onClick={() => { if (selectedStyleAnnotation && (selectedStyleAnnotation.kind === 'text' || selectedStyleAnnotation.kind === 'callout' || selectedStyleAnnotation.kind === 'rectangle' || selectedStyleAnnotation.kind === 'circle')) { updateAnnotation(selectedStyleAnnotation.id, { fillColor: color }); } }} className={cn('h-5 w-5 rounded-[6px] border', shownFillColor === color ? 'border-primary ring-2 ring-primary/40' : 'border-border')} style={{ backgroundColor: color }} />)}
            </div>
          </div>}
        </div>}
        <PdfDefaultStyleSection
          colors={COLORS}
          defaults={defaultStyle}
          canSetFromSelected={!!selectedStyleAnnotation}
          onChange={applyDefaultStyle}
          onSetFromSelected={() => {
            if (!selectedStyleAnnotation) return;
            applyDefaultStyle(extractAnnotationStyle(selectedStyleAnnotation, defaultStyle));
            toast.success('Saved as your default style');
          }}
        />
        <div className="space-y-2">{editState.annotations.filter((item) => !['comment', 'link', 'trial-balance', 'image', 'calculation', 'redaction'].includes(item.kind)).map((item) => <AnnotationRow key={item.id} item={item} selected={selectedAnnotationId === item.id} onSelect={() => { setSelectedAnnotationId(item.id); setPage(Math.max(1, visiblePages.indexOf(item.page) + 1)); }} onRename={(label) => updateAnnotation(item.id, item.kind === 'signature' ? { signerName: label, signerLabel: formatSignatureCaption(item.signerRole ?? '', label), label: `Signature — ${label || 'Untitled'}` } : { label })} onColor={item.kind === 'text' || item.kind === 'callout' ? undefined : (color) => updateAnnotation(item.id, item.kind === 'signature' ? { color, inkColor: color } : { color })} onDelete={() => deleteAnnotation(item.id)} />)}</div>
      </div>
    ); }
    if (activePanel === 'comments') {
      const comments = editState.annotations.filter((item) => item.kind === 'comment');
      const open = comments.filter((item) => !item.resolved);
      return (
        <div className="space-y-3">
          <p className="text-xs font-semibold text-foreground">COMMENTS</p>
          <p className="text-xs text-foreground">Click anywhere on the page to drop a sticky note, then type your comment and tag teammates with @.</p>
          <Button variant={activeKind === 'comment' ? 'default' : 'secondary'} aria-pressed={activeKind === 'comment'} className="w-full" onClick={() => setActiveKind(activeKind === 'comment' ? null : 'comment')}>
            Add comment
          </Button>
          {comments.length > 0 && <p className="text-[11px] text-muted-foreground">{open.length} open · {comments.length - open.length} resolved</p>}
          {comments.map((item) => {
            const text = item.value ?? item.label ?? '';
            return (
              <div
                key={item.id}
                onClick={() => { setSelectedAnnotationId(item.id); setPage(Math.max(1, visiblePages.indexOf(item.page) + 1)); }}
                className={cn('cursor-pointer rounded-[8px] border bg-background p-2.5', selectedAnnotationId === item.id ? 'border-primary' : 'border-border')}
              >
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white" style={{ backgroundColor: item.color }}>{initialsOf(item.author ?? currentMentionUser.name)}</span>
                  <span className="flex min-w-0 items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5">
                    <MessageSquare className="h-3 w-3 shrink-0" style={{ color: item.color }} />
                    <span className="truncate text-xs font-semibold text-foreground">{item.author ?? currentMentionUser.name}</span>
                  </span>
                  <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">p.{item.page}</span>
                  <button type="button" aria-label="Change colour" onClick={(event) => { event.stopPropagation(); const next = COLORS[(COLORS.indexOf(item.color) + 1) % COLORS.length]; updateAnnotation(item.id, { color: next }); }} className="h-4 w-4 shrink-0 rounded-[4px] border border-border" style={{ backgroundColor: item.color }} />
                  <Button variant="ghost" size="icon-sm" aria-label="Delete comment" onClick={(event) => { event.stopPropagation(); deleteAnnotation(item.id); }}><Trash2 /></Button>
                </div>
                <div className="mt-1.5 text-xs text-foreground">{text ? <MentionText text={text} /> : <span className="text-muted-foreground">Empty note — click to write it.</span>}</div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                  {item.resolved && <span className="rounded-full bg-muted px-2 py-0.5 font-semibold text-foreground">Resolved</span>}
                  {!!item.replies?.length && <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3" />{item.replies.length} {item.replies.length === 1 ? 'reply' : 'replies'}</span>}
                  {(item.mentions ?? []).map((name) => <span key={name} className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">@{name}</span>)}
                </div>
              </div>
            );
          })}
        </div>
      );
    }
    if (activePanel === 'links') {
      const links = editState.annotations.filter((item) => item.kind === 'link' || item.kind === 'trial-balance');
      return (
        <div className="space-y-3">
          <p className="text-xs font-semibold text-foreground">LINKS</p>
          <p className="text-xs text-foreground">Click anywhere on the page to place a link, then choose a web URL, document, file attachment, engagement item, lead sheet, or trial balance account.</p>
          <Button variant={activeKind === 'link' ? 'default' : 'secondary'} aria-pressed={activeKind === 'link'} className="w-full" onClick={() => setActiveKind(activeKind === 'link' ? null : 'link')}>Add link</Button>
          {links.map((item) => (
            <AnnotationRow
              key={item.id}
              item={item}
              selected={selectedAnnotationId === item.id}
              onSelect={() => {
                if (item.kind === 'trial-balance' || item.engagementLink || item.attachment) { void openTrialBalanceLink(item); return; }
                setSelectedAnnotationId(item.id);
                setPage(Math.max(1, visiblePages.indexOf(item.page) + 1));
              }}
              onRename={(label) => updateAnnotation(item.id, { label, value: label })}
              onColor={(color) => updateAnnotation(item.id, { color })}
              onDelete={() => deleteAnnotation(item.id)}
            />
          ))}
        </div>
      );
    }
    if (activePanel === 'redact') {
      const redactions = editState.annotations.filter((item) => item.kind === 'redaction');
      const redactionsByPage = Array.from(
        redactions.reduce((map, item) => {
          const list = map.get(item.page) ?? [];
          list.push(item);
          map.set(item.page, list);
          return map;
        }, new Map<number, PdfAnnotation[]>()),
      ).sort(([pageA], [pageB]) => {
        const posA = visiblePages.indexOf(pageA);
        const posB = visiblePages.indexOf(pageB);
        return (posA === -1 ? pageA : posA) - (posB === -1 ? pageB : posB);
      });
      const saveWatermark = () => {
        const text = watermarkText.trim();
        if (!text) return;
        const allPages = visiblePages.length ? visiblePages : [currentSourcePage];
        let targetPages: number[] | undefined;
        if (watermarkScope === 'current') {
          targetPages = [currentSourcePage];
        } else if (watermarkScope === 'range') {
          const parsed = parseWatermarkPageRange(watermarkRange, allPages.length);
          if (parsed.error) {
            setWatermarkRangeError(parsed.error);
            return;
          }
          targetPages = parsed.pages.map((displayPage) => allPages[displayPage - 1]).filter((value): value is number => value !== undefined);
        }
        setWatermarkRangeError(null);
        const opacity = Math.max(0.05, Math.min(1, Number.isFinite(watermarkOpacity) ? watermarkOpacity : 0.3));
        const rotation = Number.isFinite(watermarkRotation) ? watermarkRotation : 45;
        const fontSize = Math.max(8, Math.min(200, Number.isFinite(watermarkFontSize) ? watermarkFontSize : 48));
        const color = watermarkColor || '#595959';
        const scopePreview: PdfWatermark = { id: editingWatermarkId ?? 'preview', text, opacity, rotation, fontSize, color, ...(targetPages ? { pages: targetPages } : {}) };
        const scopeLabel = formatWatermarkScopeLabel(scopePreview, allPages);
        commitUndoable((current) => {
          const existing = getEditStateWatermarks(current, allPages);
          const nextList = editingWatermarkId
            ? updateWatermarkOnPages(existing, editingWatermarkId, { text, opacity, rotation, fontSize, color, ...(targetPages ? { pages: targetPages } : {}) }, allPages)
            : applyWatermarkToPages(existing, { text, opacity, rotation, fontSize, color, ...(targetPages ? { pages: targetPages } : {}) }, allPages);
          return withHistory(
            { ...current, watermarks: nextList, watermark: undefined },
            { kind: 'document', title: editingWatermarkId ? `Watermark "${text}" updated (${scopeLabel})` : `Watermark "${text}" applied (${scopeLabel})` },
          );
        });
        setEditingWatermarkId(null);
      };
      const removeWatermark = (wm: PdfWatermark) => {
        if (editingWatermarkId === wm.id) {
          setEditingWatermarkId(null);
          setWatermarkRangeError(null);
        }
        const allPages = visiblePages.length ? visiblePages : [currentSourcePage];
        const scopeLabel = formatWatermarkScopeLabel(wm, allPages);
        commitUndoable((current) => {
          const nextList = removeWatermarkById(getEditStateWatermarks(current, allPages), wm.id);
          return withHistory({ ...current, watermarks: nextList, watermark: undefined }, { kind: 'document', title: `Watermark "${wm.text}" removed (${scopeLabel})` });
        });
      };
      return (
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-foreground">REDACT</p>
            <p className="text-xs text-foreground">Draws a region and permanently removes the underlying page content in that area — not just a visual cover. Select any redaction box to move, resize or delete it.</p>
            <Button variant={activeKind === 'redaction' ? 'default' : 'secondary'} aria-pressed={activeKind === 'redaction'} className="w-full" onClick={() => { setCalcPick(null); setCalcPlacement(false); setActiveKind((current) => current === 'redaction' ? null : 'redaction'); }}>Add redaction</Button>
            <div className="space-y-2 pt-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground">Redactions ({redactions.length})</p>
              {redactions.length === 0 && <p className="text-xs text-foreground">No redactions placed yet.</p>}
              {redactionsByPage.map(([sourcePage, items]) => {
                const displayPage = Math.max(1, visiblePages.indexOf(sourcePage) + 1);
                return (
                  <div key={sourcePage} className="space-y-1">
                    <p className="text-[11px] font-semibold text-foreground">Page {displayPage}</p>
                    {items.map((item, idx) => (
                      <div key={item.id} className={cn('flex items-center gap-2 rounded-[8px] border bg-background px-2 py-1.5', selectedAnnotationId === item.id ? 'border-primary' : 'border-border')}>
                        <button type="button" className="min-w-0 flex-1 truncate text-left text-xs text-foreground" onClick={() => { setPage(displayPage); setSelectedAnnotationId(item.id); setSearchHighlight({ id: `${item.id}-${Date.now()}`, page: item.page, x: item.x, y: item.y, width: item.width, height: item.height }); }}>
                          Redaction {idx + 1} · {Math.round(item.width)}%×{Math.round(item.height)}%
                        </button>
                        <Button variant="ghost" size="icon-sm" aria-label={`Delete redaction ${idx + 1}`} onClick={() => { deleteAnnotation(item.id); if (selectedAnnotationId === item.id) setSelectedAnnotationId(null); }}><Trash2 /></Button>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="space-y-2 border-t border-border pt-4">
            <p className="text-xs font-semibold text-foreground">WATERMARK</p>
            <div className="space-y-1.5"><Label htmlFor="watermark-text">Text</Label><Input id="watermark-text" value={watermarkText} onChange={(event) => setWatermarkText(event.target.value)} /></div>
            <div className="space-y-1.5">
              <Label htmlFor="watermark-scope">Pages</Label>
              <Select value={watermarkScope} onValueChange={(value) => { setWatermarkScope(value as WatermarkScopeMode); setWatermarkRangeError(null); }}>
                <SelectTrigger id="watermark-scope" aria-label="Watermark pages" className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All pages</SelectItem>
                  <SelectItem value="current">Current page (page {page})</SelectItem>
                  <SelectItem value="range">Page range</SelectItem>
                </SelectContent>
              </Select>
              {watermarkScope === 'range' && (
                <div className="space-y-1">
                  <Input
                    id="watermark-pages"
                    aria-label="Watermark page range"
                    placeholder={visiblePages.length > 1 ? `e.g. 1-${Math.min(3, visiblePages.length)}` : '1'}
                    value={watermarkRange}
                    onChange={(event) => { setWatermarkRange(event.target.value); setWatermarkRangeError(null); }}
                  />
                  {watermarkRangeError && <p role="alert" className="text-xs text-destructive">{watermarkRangeError}</p>}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5"><Label htmlFor="watermark-opacity">Opacity</Label><Input id="watermark-opacity" type="number" min="0.05" max="1" step="0.05" value={watermarkOpacity} onChange={(event) => setWatermarkOpacity(Number(event.target.value))} /></div>
              <div className="space-y-1.5"><Label htmlFor="watermark-rotation">Rotation°</Label><Input id="watermark-rotation" type="number" value={watermarkRotation} onChange={(event) => setWatermarkRotation(Number(event.target.value))} /></div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5"><Label htmlFor="watermark-font-size">Font size</Label><Input id="watermark-font-size" type="number" min="8" max="200" value={watermarkFontSize} onChange={(event) => setWatermarkFontSize(Number(event.target.value))} /></div>
              <div className="space-y-1.5"><Label htmlFor="watermark-color">Colour</Label><div className="flex items-center gap-2"><input id="watermark-color" type="color" value={watermarkColor} onChange={(event) => setWatermarkColor(event.target.value)} aria-label="Watermark colour" className="h-9 w-10 cursor-pointer rounded-[10px] border border-input bg-background p-1" /><span className="text-xs tabular-nums text-foreground">{watermarkColor}</span></div></div>
            </div>
            <div className="flex gap-2">
              {editingWatermarkId && <Button variant="secondary" className="flex-1" onClick={() => { setEditingWatermarkId(null); setWatermarkRangeError(null); }}>Cancel</Button>}
              <Button className="flex-1" disabled={!watermarkText.trim()} onClick={saveWatermark}><Save />{editingWatermarkId ? 'Update' : watermarkScope === 'all' ? 'Apply to all pages' : watermarkScope === 'current' ? `Apply to page ${page}` : 'Apply to pages'}</Button>
            </div>
            <div className="space-y-1.5 pt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground">Watermarks ({activeWatermarks.length})</p>
              {activeWatermarks.length === 0 && <p className="text-xs text-foreground">No watermarks applied.</p>}
              {activeWatermarks.map((wm) => {
                const scopeLabel = formatWatermarkScopeLabel(wm, visiblePages.length ? visiblePages : [currentSourcePage]);
                return (
                <div key={wm.id} className={cn('flex items-center gap-2 rounded-[8px] border bg-background px-2 py-1.5', editingWatermarkId === wm.id ? 'border-primary' : 'border-border')}>
                  <span className="h-4 w-4 shrink-0 rounded-[4px] border border-border" style={{ backgroundColor: wm.color }} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-foreground">{wm.text} · {scopeLabel}</p>
                    <p className="truncate text-[11px] text-foreground">{wm.fontSize}pt · {Math.round(wm.opacity * 100)}% · {wm.rotation}°</p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => {
                    setEditingWatermarkId(wm.id);
                    setWatermarkText(wm.text);
                    setWatermarkOpacity(wm.opacity);
                    setWatermarkRotation(wm.rotation);
                    setWatermarkFontSize(wm.fontSize);
                    setWatermarkColor(wm.color);
                    setWatermarkRangeError(null);
                    if (wm.pages === undefined) {
                      setWatermarkScope('all');
                      setWatermarkRange('');
                    } else {
                      setWatermarkScope('range');
                      setWatermarkRange(formatWatermarkRangeInput(wm, visiblePages.length ? visiblePages : [currentSourcePage]));
                    }
                  }}>Edit</Button>
                  <Button variant="ghost" size="sm" aria-label={`Remove watermark ${wm.text}`} onClick={() => removeWatermark(wm)}>Remove</Button>
                </div>
                );
              })}
            </div>
          </div>
        </div>
      );
    }
    if (activePanel === 'details') return (
      <div className="space-y-4">
        <div>
          <p className="text-xs font-semibold text-foreground">BOOKMARKS</p>
          <div className="mt-2 flex gap-2"><Input value={bookmarkTitle} onChange={(event) => setBookmarkTitle(event.target.value)} placeholder="Bookmark title" /><Input className="w-16" type="number" min={1} max={visiblePages.length} value={page} readOnly /><Button size="icon-sm" disabled={!bookmarkTitle.trim()} onClick={() => { setEditState((current) => withHistory({ ...current, bookmarks: [...(current.bookmarks ?? []), { id: crypto.randomUUID(), title: bookmarkTitle.trim(), page }] }, { kind: 'document', title: `Bookmark "${bookmarkTitle.trim()}" added`, page })); setBookmarkTitle(''); }} aria-label="Add bookmark"><Plus /></Button></div>
          <div className="mt-2 space-y-2">{(editState.bookmarks ?? []).length === 0 && <p className="text-xs text-foreground">No bookmarks yet.</p>}{(editState.bookmarks ?? []).map((bookmark) => <div key={bookmark.id} className="flex items-center gap-2 rounded-[8px] border border-border bg-background px-2 py-2"><Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start truncate" onClick={() => setPage(Math.min(visiblePages.length, Math.max(1, bookmark.page)))}>{bookmark.title} · p.{bookmark.page}</Button><Button variant="ghost" size="icon-sm" aria-label="Delete bookmark" onClick={() => setEditState((current) => ({ ...current, bookmarks: (current.bookmarks ?? []).filter((item) => item.id !== bookmark.id) }))}><Trash2 /></Button></div>)}</div>
        </div>
        <div className="space-y-2 border-t border-border pt-4">
          <p className="text-xs font-semibold text-foreground">DOCUMENT PROPERTIES</p>
          {(['title', 'author', 'subject', 'keywords', 'creator'] as const).map((key) => <Input key={key} value={properties[key]} onChange={(event) => setProperties((current) => ({ ...current, [key]: event.target.value }))} placeholder={key.charAt(0).toUpperCase() + key.slice(1)} />)}
          <Button className="w-full" onClick={() => { setEditState((current) => withHistory({ ...current, properties }, { kind: 'document', title: 'Document properties updated' })); toast.success('Document properties updated.'); }}>Save properties</Button>
        </div>
        <div className="border-t border-border pt-4"><p className="text-xs font-semibold text-foreground">FONTS ON THIS PAGE</p><div className="mt-2 space-y-1">{detectedFonts.length ? detectedFonts.map((font) => <p key={font} className="truncate text-xs text-foreground">{font}</p>) : <p className="text-xs text-foreground">No font names detected.</p>}</div></div>
      </div>
    );
    if (activePanel === 'ocr') return (
      <div className="space-y-3">
        <p className="text-xs font-semibold text-foreground">OCR</p>
        <p className="text-xs text-foreground">Recognizes text across the document and makes it available for search and Ask Luka.</p>
        <Button className="w-full" disabled={ocrRunning} onClick={() => void runOcr()}>{ocrRunning ? <Loader2 className="animate-spin" /> : <ScanText />}Make document searchable</Button>
        <div className="border-t border-border pt-3"><p className="text-xs font-semibold text-foreground">PAGE {page} TEXT</p><div className="mt-2 max-h-72 overflow-auto rounded-[8px] border border-border bg-background p-2 text-xs text-foreground">{editState.ocrText?.[String(currentSourcePage)] || 'Run OCR to extract searchable text.'}</div></div>
      </div>
    );
    if (activePanel === 'calculations') {
      const setRow = (index: number, changes: Partial<CalcRow>) => setCalcRows((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, ...changes } : item));
      const focusAmount = (index: number) => window.setTimeout(() => (window.document.querySelector(`[data-calc-amount="${index}"]`) as HTMLInputElement | null)?.focus(), 0);
      const addLine = () => { setCalcRows((current) => [...current, emptyCalcRow()]); focusAmount(calcRows.length); };
      const tie = tieStatus(effectiveCalcResult, calcCompare?.value);
      const calculationQuery = placedCalcSearch.trim().toLocaleLowerCase();
      const filteredCalculations = (editState.calculations ?? []).filter((calculation) => {
        const pageNumber = Math.max(1, visiblePages.indexOf(calculation.page) + 1);
        return [calculation.title, ...(calculation.comments ?? []), String(calculation.result), formatAmount(calculation.result), `Page ${pageNumber}`]
          .some((value) => value.toLocaleLowerCase().includes(calculationQuery));
      });
      const sectionLabel = 'calc-section-label';
      const amountTexts = [
        ...calcRows.map((row) => row.value === '' ? '0' : formatAmount(Number(row.value) || 0)),
        calcResultDraft ?? formatAmount(effectiveCalcResult),
        ...(calcCompare ? [formatAmount(calcCompare.value)] : []),
        ...(calcIncludeDifference && tie ? [formatAmount(tie.difference ?? 0)] : []),
      ];
      const amountColWidth = Math.max(96, Math.min(18, Math.max(...amountTexts.map((text) => text.length))) * 8 + 46);
      const lineGrid = 'calc-line-grid grid items-center gap-2';
      const gridStyle = { gridTemplateColumns: `minmax(0, 1fr) ${amountColWidth}px 48px`, '--calc-amount-width': `${amountColWidth}px` } as React.CSSProperties;
      const resultGrid = lineGrid;
      const card = 'border-b border-border pb-5';
      return (
      <div className="pdf-calculator-panel flex flex-col gap-5 pb-4 text-[13px]">
        <div className="flex items-center justify-between gap-2">
          <p className="calc-title flex items-center gap-1.5"><Calculator className="h-3.5 w-3.5" />{editingCalcId ? 'Editing calculation' : 'New calculation'}</p>
          <Button variant="ghost" className="calc-text-action h-9 shrink-0 px-0" onClick={resetCalculator}>Reset</Button>
        </div>
        <div className={card}>
          <div className="flex flex-col gap-2">
            {showCalcHeader ? (
              <div className="mb-3.5 flex flex-col gap-1.5">
                <div className="flex items-center justify-between"><Label htmlFor="calc-header" className={cn(sectionLabel, 'flex h-9 items-center')}>Header</Label><Button variant="ghost" className="calc-text-action h-9 px-0" onClick={() => { setCalcTitle(''); setShowCalcHeader(false); }}>Remove header</Button></div>
                <Input id="calc-header" className="h-8 text-[13px] placeholder:italic" value={calcTitle} onChange={(event) => setCalcTitle(event.target.value)} placeholder="Type heading" />
              </div>
            ) : null}
            <div className={cn(lineGrid, sectionLabel, 'calc-column-labels -mb-0.5')} style={gridStyle}><span>Description</span><span className="pr-2 text-right">Amount</span><span /></div>
            {calcRows.map((row, index) => (
              <div key={index} className={cn(lineGrid, 'group/calc-row')} style={gridStyle} onMouseEnter={() => setCalcHover(row.source ?? null)} onMouseLeave={() => setCalcHover(null)}>
                <div className="relative min-w-0">
                {index > 0 && (<DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Line ${index + 1} operator ${OP_LABEL[row.operator]}`} onKeyDown={(event) => { const operator = KEY_TO_OP[event.key]; if (operator) { event.preventDefault(); setRow(index, { operator }); } }} className="calc-operator-chip absolute right-1 top-1/2 z-10 flex h-7 w-6 -translate-y-1/2 items-center justify-center rounded-[6px] bg-primary/10 text-[13px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{OP_LABEL[row.operator]}</Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="min-w-[120px]">
                        {(['+', '-', '×', '÷'] as const).map((operator) => (
                          <DropdownMenuItem key={operator} onSelect={() => setRow(index, { operator })} className={cn('h-8 gap-2 text-[13px]', row.operator === operator && 'font-semibold text-primary')}>
                            <span className="w-4 text-center">{OP_LABEL[operator]}</span>{operator === '+' ? 'Add' : operator === '-' ? 'Subtract' : operator === '×' ? 'Multiply' : 'Divide'}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>)}
                <Input aria-label={`Description ${index + 1}`} aria-invalid={calcDescError && (index === 0 || row.value.trim() !== '') && !row.comment.trim()} title={row.comment} className={cn('h-9 min-w-0 overflow-hidden whitespace-nowrap text-ellipsis px-2.5 text-[13px]', index > 0 && 'pr-9', calcDescError && (index === 0 || row.value.trim() !== '') && !row.comment.trim() && 'border-destructive focus-visible:ring-destructive')} value={row.comment} onChange={(event) => setRow(index, { comment: event.target.value })} placeholder={index === 0 ? 'Starting value' : 'Description'} />
                </div>
                <CalcAmountInput
                  index={index}
                  value={row.value}
                  linked={!!row.source}
                  picking={calcPick?.target === 'row' && calcPick.index === index}
                  onValue={(value) => setRow(index, { value, source: null })}
                  onOperator={(operator) => setRow(index, { operator })}
                  onEnter={() => { if (index === calcRows.length - 1) addLine(); else focusAmount(index + 1); }}
                  onPasteMany={(values) => setCalcRows((current) => [...current.slice(0, index), ...values.map((value, offset) => ({ ...(offset === 0 ? current[index] : emptyCalcRow()), value: String(value), source: null })), ...current.slice(index + 1)])}
                  onPick={() => { setCalcPlacement(false); setActiveKind(null); setCalcPick((current) => current?.target === 'row' && current.index === index ? null : { target: 'row', index }); }}

                />
                <div className="flex opacity-0 transition-opacity group-hover/calc-row:opacity-100 group-focus-within/calc-row:opacity-100"><Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" className="h-8 w-6 text-primary" onClick={() => { setCalcRows((current) => [...current.slice(0, index + 1), emptyCalcRow(), ...current.slice(index + 1)]); focusAmount(index + 1); }} aria-label={`Insert line after ${index + 1}`}><Plus /></Button></TooltipTrigger><TooltipContent>Insert line below</TooltipContent></Tooltip><Button variant="ghost" size="icon-sm" className="h-8 w-6 text-foreground/60 hover:text-foreground" disabled={calcRows.length === 1} onClick={() => setCalcRows((current) => current.filter((_, rowIndex) => rowIndex !== index))} aria-label={`Remove line ${index + 1}`}><Trash2 /></Button></div>
              </div>
            ))}
            {calcDescError && calcRows.some((row, index) => (index === 0 || row.value.trim() !== '') && !row.comment.trim()) && <p className="text-[13px] text-destructive">Add a description to each line before placing.</p>}

          </div>
          <div className="-mx-4 my-5 border-t border-border" />
          <div className={resultGrid} style={gridStyle}>
            <Input id="calc-result-label" aria-label="Result label" className="h-8 min-w-0 px-2.5 text-[13px] placeholder:italic" value={calcResultLabel} onChange={(event) => setCalcResultLabel(event.target.value)} placeholder="Result" />
            <Input id="calc-result" aria-label="Result" inputMode="decimal" className="calc-result-value h-8 min-w-0 px-2.5 text-right text-[13px] font-normal tabular-nums" value={calcResultDraft ?? formatAmount(effectiveCalcResult)} onFocus={() => setCalcResultDraft(formatAmount(effectiveCalcResult))} onChange={(event) => { setCalcResultDraft(formattedNumberEntry(event.currentTarget)); setCalcResultOverride(parseAmount(event.target.value)); }} onBlur={() => setCalcResultDraft(null)} />
            <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" className={cn('h-8 w-6 text-primary', calcPick?.target === 'compare' && 'bg-primary/10')} aria-label="Compare by" aria-pressed={calcPick?.target === 'compare'} onClick={() => { setCalcPlacement(false); setActiveKind(null); setCalcPick((current) => current?.target === 'compare' ? null : { target: 'compare' }); }}><Crosshair /></Button></TooltipTrigger><TooltipContent>Compare by</TooltipContent></Tooltip>
          </div>
          {calcCompare && <div className="mt-2 flex flex-col gap-2">
            {calcIncludeCompare && <div className={resultGrid} style={gridStyle} onMouseEnter={() => setCalcHover(calcCompare.source ?? null)} onMouseLeave={() => setCalcHover(null)}><span className="min-w-0 truncate text-[13px]" title={calcCompare.label}>{calcCompare.label}</span><span className="pr-2.5 text-right text-[13px] tabular-nums">{formatAmount(calcCompare.value)}</span><Button variant="ghost" size="icon-sm" className="h-8 w-6 text-foreground/60 hover:text-foreground" aria-label="Remove comparison" onClick={() => setCalcIncludeCompare(false)}><X /></Button></div>}
            {calcIncludeDifference && <div className={resultGrid} style={gridStyle}><Input aria-label="Difference label" className="h-8 min-w-0 px-2.5 text-[13px] placeholder:italic" value={calcDifferenceLabel} onChange={(event) => setCalcDifferenceLabel(event.target.value)} placeholder="Difference" /><span className="pr-2.5 text-right text-[13px] tabular-nums">{formatAmount(tie?.difference ?? 0)}</span><Button variant="ghost" size="icon-sm" className="h-8 w-6 text-foreground/60 hover:text-foreground" aria-label="Remove difference" onClick={() => setCalcIncludeDifference(false)}><X /></Button></div>}
          </div>}

        </div>
        <div className="calc-preview flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <p className={sectionLabel}>Preview</p>
            <div className="flex items-center gap-2">
              <input type="color" value={calcColor} onChange={(event) => setCalcColor(event.target.value)} aria-label="Calculation colour" className="h-8 w-8 cursor-pointer rounded-[10px] border border-input bg-background p-1" />
            </div>
          </div>
          <CalculationPreview key={editingCalcId ?? 'new'} initialScale={calcPreviewInitialScale} onSizeChange={captureCalcPreviewSize}>
            <CalcStamp title={calcTitle} color={calcColor} result={effectiveCalcResult} style="full" tie={calcIncludeDifference ? tie : null} compare={calcCompare && (calcIncludeCompare || calcIncludeDifference) ? { label: calcIncludeCompare ? calcCompare.label : '', value: calcCompare.value } : null} resultLabel={calcResultLabel} differenceLabel={calcDifferenceLabel} includeCompare={calcIncludeCompare} includeDifference={calcIncludeDifference} showResult={calcShowResult} showCompare={calcIncludeCompare && calcShowCompare} showDifference={calcIncludeDifference && calcShowDifference} rows={calcRows.filter((row, index) => index === 0 || row.value.trim() !== '').map((row) => ({ operator: row.operator, label: row.comment, value: Number(row.value) || 0, visible: row.visible }))} onToggle={(line, checked) => { if (typeof line === 'number') { const originalIndex = calcRows.map((row, index) => ({ row, index })).filter(({ row, index }) => index === 0 || row.value.trim() !== '')[line]?.index; if (originalIndex !== undefined) setRow(originalIndex, { visible: checked }); } else if (line === 'result') setCalcShowResult(checked); else if (line === 'compare') setCalcShowCompare(checked); else setCalcShowDifference(checked); }} />
          </CalculationPreview>
          <div className="flex gap-2">
            {editingCalcId && <Button variant="outline" className="calc-panel-action h-9 flex-1 text-[13px]" onClick={resetCalculator}>Discard changes</Button>}
            <Button className={cn('calc-panel-action h-9 flex-1 text-[13px]', calcPlacement && 'bg-primary/85 ring-2 ring-ring ring-offset-2')} aria-pressed={calcPlacement} disabled={!calcPlacement && !calcRows.some((row) => (Number(row.value) || 0) !== 0)} onClick={() => { setCalcPick(null); armCalcPlacement(); }}>{editingCalcId ? <Save /> : <Plus />}{editingCalcId ? 'Update stamp' : 'Place on page'}</Button>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <div><p className={sectionLabel}>History</p><p className="calc-history-helper mt-1 text-muted-foreground">Placed calculations</p></div>
          <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground" /><Input aria-label="Search placed calculations" placeholder="Search placed calculations" value={placedCalcSearch} onChange={(event) => setPlacedCalcSearch(event.target.value)} className="pl-8" /></div>
          {filteredCalculations.length === 0 && <p className="text-[13px] text-foreground">{calculationQuery ? 'No calculations match your search.' : 'No calculations placed on the document yet.'}</p>}
          {filteredCalculations.map((calculation) => {
            const pageLabel = Math.max(1, visiblePages.indexOf(calculation.page) + 1);
            const status = tieStatus(calculation.result, calculation.compareTo);
            return (
              <div key={calculation.id} onMouseEnter={() => setHoveredCalcId(calculation.id)} onMouseLeave={() => setHoveredCalcId(null)} className={cn('flex items-start gap-1 rounded-[8px] border bg-card p-3', editingCalcId === calculation.id ? 'border-primary' : 'border-border', hoveredCalcId === calculation.id && 'bg-muted/40')} style={hoveredCalcId === calculation.id && editingCalcId !== calculation.id ? { borderColor: calculation.color } : undefined}>
                <button type="button" className="calc-history-row min-w-0 flex-1 text-left" onClick={() => { setPage(pageLabel); setPulseCalc({ id: calculation.id, key: Date.now() }); window.setTimeout(() => setPulseCalc((current) => (current?.id === calculation.id ? null : current)), 2400); }}>
                  <span className="flex items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: calculation.color }} /><span className="calc-body-semibold truncate text-[13px] text-foreground">{calculation.title || 'Calculation'}</span></span>
                  <span className="calc-history-meta mt-0.5 block truncate pl-4 tabular-nums">{resolveCalcLabel(calculation.resultLabel, 'Result')} = {formatAmount(calculation.result)}{status && <span className={cn('ml-1.5', status.ties ? 'text-success' : 'text-destructive')}>{status.ties ? '✓' : '≠'}</span>}</span>
                  {calculation.author && <span className="calc-history-meta block truncate pl-4">{calculation.author.split(' ')[0]}{calculation.createdAt ? ` · ${new Date(calculation.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}</span>}
                </button>
                <span className="calc-history-meta mt-0.5 shrink-0 rounded-full bg-muted px-2 py-0.5">Page {pageLabel}</span>
                <Button variant="ghost" size="icon-sm" className="h-8 w-7 shrink-0 text-foreground/60 hover:text-foreground" aria-label="Edit calculation" onClick={() => startEditCalculation(calculation)}><Pencil /></Button>
                <Button variant="ghost" size="icon-sm" className="h-8 w-7 shrink-0 text-foreground/60 hover:bg-destructive/10 hover:text-destructive" aria-label="Delete calculation" onClick={() => { if (editingCalcId === calculation.id) resetCalculator(); commitUndoable((current) => ({ ...current, calculations: (current.calculations ?? []).filter((item) => item.id !== calculation.id), annotations: current.annotations.filter((item) => item.id !== calculation.id) })); }}><Trash2 /></Button>
              </div>
            );
          })}
        </div>

      </div>
      );
    }
    if (activePanel === 'luka') return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-3 py-5 text-center"><LukaIcon size={44} className="mb-3" animated={lukaLoading} /><p className="text-sm font-semibold text-foreground">Ask Luka about this document</p><p className="mt-2 max-w-xs text-xs text-foreground">Luka uses the page you are viewing and can place an answer as a note or calculation.</p><div className="mt-4 flex flex-wrap justify-center gap-2">{['Summarize this page'].map((prompt) => <Button key={prompt} variant="secondary" size="sm" onClick={() => void askLuka(prompt)}>{prompt}</Button>)}</div>{lukaLoading && <Loader2 className="mt-5 h-5 w-5 animate-spin text-primary" />}{lukaAnswer && <div className="mt-5 w-full rounded-[8px] border border-border bg-background p-3 text-left text-xs text-foreground"><p>{lukaAnswer}</p><div className="mt-3 flex gap-2"><Button size="sm" variant="secondary" onClick={() => addAnnotation({ id: crypto.randomUUID(), kind: 'comment', page: currentSourcePage, x: 80, y: 8, width: 4, height: 4, color: '#f59e0b', label: lukaAnswer })}>Add note</Button><Button size="sm" variant="secondary" onClick={() => { const numeric = Number(lukaAnswer.match(/-?[\d,]+(?:\.\d+)?/)?.[0]?.replace(/,/g, '')); if (!Number.isFinite(numeric)) return toast.error('This answer does not contain a calculation result.'); setCalcTitle(lukaQuestion); setCalcRows([{ value: String(numeric), operator: '+', comment: lukaQuestion.slice(0, 40) }]); setActivePanel('calculations'); }}>Use result</Button></div></div>}</div>
        <div className="shrink-0 border-t border-border bg-card p-3"><Textarea size="default" className="min-h-[76px] p-3 text-xs" value={lukaQuestion} onChange={(event) => setLukaQuestion(event.target.value)} placeholder="Ask Luka about this document…" /><Button className="mt-2 w-full" disabled={lukaLoading || !lukaQuestion.trim()} onClick={() => void askLuka(lukaQuestion)}>{lukaLoading ? <Loader2 className="animate-spin" /> : <ArrowRight />}Send</Button></div>
      </div>
    );
    return (
      <div className="space-y-4">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground"><LockKeyhole className="h-3.5 w-3.5" />ENCRYPT</p>
          <div className="mt-2 space-y-2">
            <Input type="password" placeholder="User password" value={userPassword} onChange={(event) => setUserPassword(event.target.value)} />
            <Input type="password" placeholder="Owner password" value={ownerPassword} onChange={(event) => setOwnerPassword(event.target.value)} />
            {Object.entries(editState.security ?? {}).map(([key, checked]) => <label key={key} className="flex cursor-pointer items-center gap-2 text-xs text-foreground"><Checkbox checked={checked} onCheckedChange={(value) => setEditState((current) => ({ ...current, security: { ...(current.security ?? emptyPdfEditState().security), [key]: value === true } as PdfEditState['security'] }))} />{key.replace(/([A-Z])/g, ' $1').replace(/^./, (value) => value.toUpperCase())}</label>)}
            <Button className="w-full" disabled={!userPassword && !ownerPassword} onClick={() => toast.success('Document encryption settings applied. They are used when the protected copy is generated on save.')}>Encrypt document</Button>
            <p className="text-[11px] text-foreground">Passwords and permissions are stored with this document and applied when the protected copy is generated on save.</p>
          </div>
        </div>
        <div className="border-t border-border pt-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground"><LockKeyhole className="h-3.5 w-3.5" />DECRYPT</p>
          <div className="mt-2 space-y-2">
            <Input type="password" placeholder="Password" value={decryptPassword} onChange={(event) => setDecryptPassword(event.target.value)} />
            <Button variant="secondary" className="w-full" disabled={!decryptPassword} onClick={() => { setUserPassword(''); setOwnerPassword(''); setDecryptPassword(''); setEditState((current) => ({ ...current, security: emptyPdfEditState().security })); toast.success('Document decrypted. Passwords and permission restrictions were removed.'); }}>Decrypt document</Button>
          </div>
        </div>
        <div className="border-t border-border pt-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground"><ShieldCheck className="h-3.5 w-3.5" />SANITIZE & OPTIMIZE</p>
          <p className="my-2 text-xs text-foreground">Sanitize removes embedded JavaScript, embedded files, and open/document actions. Optimize removes unreferenced objects, compresses streams, and linearizes the file.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant={editState.sanitize ? 'default' : 'secondary'} onClick={() => { setEditState((current) => ({ ...current, sanitize: !current.sanitize })); toast.success('Sanitization setting updated.'); }}>Sanitize</Button>
            <Button variant={editState.optimize ? 'default' : 'secondary'} onClick={() => { setEditState((current) => ({ ...current, optimize: !current.optimize })); toast.success('Optimization setting updated.'); }}>Optimize</Button>
          </div>
        </div>
      </div>
    );
  }, [activeColor, activeFillColor, activeKind, activePanel, activeWatermarks, applyDefaultStyle, armCalcPlacement, askLuka, bookmarkTitle, calcColor, calcPlacement, calcRows, calcTitle, calcPick, calcCompare, calcResultLabel, calcDifferenceLabel, calcResultOverride, calcShowResult, calcShowCompare, calcShowDifference, calcIncludeCompare, calcIncludeDifference, commitUndoable, defaultStyle, showCalcHeader, calcPreviewInitialScale, captureCalcPreviewSize, placedCalcSearch, hoveredCalcId, calcDescError, setSearch, effectiveCalcResult, calcResultDraft, currentSourcePage, decryptPassword, editingCalcId, editingWatermarkId, resetCalculator, startEditCalculation, placeCalculation, deleteAnnotation, detectedFonts, editState, goToMatch, jumpToMatch, lukaAnswer, lukaLoading, lukaQuestion, ocrRunning, ownerPassword, docImages, goToImage, page, pdf, properties, runOcr, runSearch, scanDocumentImages, scanningImages, search, searchIndex, searching, searchResults, selectedAnnotationId, selectedPages, updateAnnotation, userPassword, visiblePages, watermarkColor, watermarkFontSize, watermarkOpacity, watermarkRange, watermarkRangeError, watermarkRotation, watermarkScope, watermarkText]);

  const historyEntries = useMemo(() => {
    const fallbackDate = document?.updated_at ?? document?.created_at ?? new Date().toISOString();
    const rectOf = (targetId?: string) => {
      const match = targetId ? editState.annotations.find((item) => item.id === targetId) : undefined;
      return match ? { x: match.x, y: match.y, width: match.width, height: match.height } : null;
    };
    const stored = (editState.history ?? []).map((entry) => ({
      id: entry.id,
      page: entry.page,
      author: entry.author,
      createdAt: entry.createdAt,
      kind: entry.kind as PdfAnnotationKind,
      title: entry.title,
      color: entry.color,
      targetId: entry.targetId,
      ...(rectOf(entry.targetId) ?? { x: 0, y: 0, width: 0, height: 0 }),
    }));
    const entries = stored.length
      ? stored
      : editState.annotations.map((item) => ({
          id: item.id,
          page: item.page,
          author: item.author ?? currentMentionUser.name,
          createdAt: item.createdAt ?? fallbackDate,
          kind: item.kind,
          title: item.label || item.value || `${item.kind.replace('-', ' ')} added`,
          color: item.color,
          targetId: item.id,
          x: item.x, y: item.y, width: item.width, height: item.height,
        }));
    return [...entries].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }, [document, editState.annotations, editState.history]);

  const goToHistoryEntry = useCallback((entry: { id: string; page: number; x: number; y: number; width: number; height: number; targetId?: string }) => {
    const position = visiblePages.indexOf(entry.page);
    if (position >= 0) setPage(position + 1);
    else if (entry.page > 0) setPage(Math.min(visiblePages.length, entry.page));
    if (entry.targetId) setSelectedAnnotationId(entry.targetId);
    if (entry.width > 0 || entry.height > 0) setSearchHighlight({ id: `${entry.id}-${Date.now()}`, page: entry.page, x: entry.x, y: entry.y, width: entry.width, height: entry.height });
    setHistoryOpen(false);
  }, [visiblePages]);

  if (loading) return <div className="flex h-full items-center justify-center gap-3 text-foreground"><Loader2 className="h-5 w-5 animate-spin text-primary" />Opening PDF…</div>;
  if (error || !pdf || !document) return <div className="flex h-full flex-col items-center justify-center gap-3"><FileText className="h-10 w-10 text-muted-foreground" /><p className="text-sm font-semibold text-foreground">Unable to open PDF</p><p className="max-w-md text-center text-xs text-foreground">{error}</p></div>;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <input ref={imageInputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void handleImageFile(file); }} />
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <Popover open={historyOpen} onOpenChange={setHistoryOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="-ml-2 gap-1.5 text-xs font-medium">
              <History />
              Version {document.current_version}
              <ChevronDown className={cn('transition-transform', historyOpen && 'rotate-180')} />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[380px] p-0">
            <div className="border-b border-border px-3 py-2">
              <p className="text-xs font-semibold text-foreground">History of changes</p>
              <p className="text-[11px] text-foreground">{historyEntries.length} change{historyEntries.length === 1 ? '' : 's'} · click one to jump to it</p>
            </div>
            <ScrollArea className="max-h-[320px]">
              <div className="p-2">
                {historyEntries.length === 0 && <p className="px-2 py-6 text-center text-xs text-foreground">No changes yet.</p>}
                {historyEntries.map((entry) => {
                  const KindIcon = KIND_ICONS[entry.kind] ?? MousePointer2;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => goToHistoryEntry(entry)}
                      className={cn('flex w-full items-start gap-2.5 rounded-[8px] px-2 py-2 text-left hover:bg-muted', editingCalcId === entry.targetId && 'bg-primary/10 ring-1 ring-primary')}
                    >
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                        style={{ backgroundColor: entry.color }}
                      >
                        {initialsOf(entry.author)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <KindIcon className="h-3 w-3 shrink-0" style={{ color: entry.color }} />
                          <span className="truncate text-xs font-semibold text-foreground">{entry.title}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-foreground">
                          {entry.author}{entry.page > 0 ? ` · Page ${entry.page}` : ''} · {new Date(entry.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </ScrollArea>
          </PopoverContent>
        </Popover>
        <div className="flex items-center gap-2">
          {editing ? <>
            {manualSave ? <Button size="sm" disabled={saving} onClick={() => void handleSave()}>{saving ? <Loader2 className="animate-spin" /> : <Save />}Save</Button> : saveStatus !== 'idle' && <span role="status" data-status={saveStatus} className="pdf-save-status flex items-center gap-1.5">{saveStatus === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : saveStatus === 'saved' ? <Check className="h-3.5 w-3.5" /> : null}{saveStatus === 'saving' ? 'Saving…' : saveStatus === 'saved' ? 'All changes saved' : 'Changes not saved'}</span>}
            {!popout && <Button variant="secondary" size="sm" onClick={() => void finishEditing()}>Done</Button>}
            {!popout && <Button variant="secondary" size="sm" onClick={openEditorWindow}><ExternalLink />Edit in window</Button>}
          </> : <>
            <PdfEditSplitButton showWindowItem={!popout} onEdit={() => setEditing(true)} onEditInWindow={openEditorWindow} />
            <Button variant="secondary" size="sm" onClick={() => void downloadPdf()}><Download />Download</Button>
            <Button variant="destructive" size="sm" disabled={deleting} onClick={() => setConfirmDelete(true)}><Trash2 />Delete</Button>
          </>}
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-36 shrink-0 border-r border-border bg-muted/30 lg:block"><ScrollArea className="h-full p-2">{visiblePages.map((sourcePage, index) => <Thumbnail key={`${sourcePage}-${index}`} pdf={pdf} pageNumber={sourcePage} label={index + 1} rotation={editState.rotations[String(sourcePage)] ?? 0} active={page === index + 1} onClick={() => setPage(index + 1)} />)}</ScrollArea></aside>
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="pdf-page-bar-container shrink-0">
          <div className={cn('pdf-page-bar flex items-center justify-between border-b border-border px-4', editing && 'pdf-page-bar-editing')}>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="icon-sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft /></Button><span className="text-xs text-foreground">Page {page} of {visiblePages.length}</span><Button variant="ghost" size="icon-sm" disabled={page >= visiblePages.length} onClick={() => setPage((value) => value + 1)}><ChevronRight /></Button>
            </div>
            {editing && <div className="pdf-page-bar-history flex items-center gap-2" role="group" aria-label="Undo and redo">
              <Tooltip><TooltipTrigger asChild><Button variant="secondary" size="sm" disabled={!undoStack.past.length} onClick={handleUndo} aria-label="Undo"><Undo2 /><span className="pdf-history-label">Undo</span></Button></TooltipTrigger><TooltipContent>Undo ({typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z'})</TooltipContent></Tooltip>
              <Tooltip><TooltipTrigger asChild><Button variant="secondary" size="sm" disabled={!undoStack.future.length} onClick={handleRedo} aria-label="Redo"><Redo2 /><span className="pdf-history-label">Redo</span></Button></TooltipTrigger><TooltipContent>Redo ({typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘⇧Z' : 'Ctrl+Shift+Z'})</TooltipContent></Tooltip>
            </div>}
            <div className="flex items-center gap-1"><Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(0.5, value - 0.1))}><ZoomOut /></Button><span className="w-12 text-center text-xs text-foreground">{Math.round(effectiveZoom * 100)}%</span><Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(2, value + 0.1))}><ZoomIn /></Button></div>
          </div>
          </div>
          {editing && (calcPlacement || calcPick || (activeKind && (PLACE_NOUN[activeKind] || activeKind === 'redaction'))) && <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-primary/10 px-4"><span className="text-[13px] font-medium text-primary">{calcPlacement ? 'To place a calculation, click on the page.' : calcPick ? (calcPick.target === 'compare' ? 'Compare by: click a figure on the page' : 'Pick from page: click a number on the page') : activeKind === 'link' ? 'To place a link, click on the page.' : activeKind === 'comment' ? 'To place a comment, click on the respective line item.' : activeKind === 'redaction' ? 'To add a redaction, drag over the area to redact.' : `To place a ${activeKind ? PLACE_NOUN[activeKind] : ''}, click on the respective line item.`}</span><Button variant="ghost" size="sm" className="h-7" onClick={() => { setActiveKind(null); setCalcPick(null); setCalcPlacement(false); }}>Cancel</Button></div>}
          <div ref={viewerRef} className={cn("min-h-0 flex-1 overflow-auto bg-muted/30", toolsCollapsed && "overflow-x-hidden")}><div className="flex min-h-full w-max min-w-full items-start justify-center p-6"><CanvasPage onTrialBalanceLink={openTrialBalanceLink} onOpenAttachment={setAttachmentPreview} trialBalanceAccounts={trialBalanceAccounts} pdf={pdf} pageNumber={currentSourcePage} zoom={effectiveZoom} rotation={editState.rotations[String(currentSourcePage)] ?? 0} annotations={pageAnnotations} activeKind={editing ? activeKind : null} color={activeColor} fillColor={activeFillColor} textColor={activeTextColor} editing={editing} watermark={currentPageWatermark} editingTextId={editing ? editingTextId : null} onEditText={setEditingTextId} onEditSignature={(sig) => setSignatureDialog({ annotation: sig, isEdit: true })} onAdd={addAnnotation} onSelect={setSelectedAnnotationId} selectedId={selectedAnnotationId} highlight={searchHighlight} onUpdate={updateAnnotation} onDelete={deleteAnnotation} placingCalc={editing && calcPlacement} onPlaceCalc={placeCalculation} pickingValue={editing && !!calcPick} onPickValue={handlePickValue} sourceHighlight={editing && activePanel === 'calculations' ? calcHover : null} calculations={editState.calculations} hoveredCalcId={hoveredCalcId} onHoverCalc={setHoveredCalcId} pulseCalc={pulseCalc} placeNoun={editing && activeKind ? PLACE_NOUN[activeKind] ?? null : null} /></div></div>
        </section>
        {editing && <aside style={{ width: toolsCollapsed ? 48 : editPanelWidth }} className={cn("relative flex min-h-0 shrink-0 border-l border-border bg-card", !toolsCollapsed && "pdf-edit-panel min-w-[360px] max-w-[calc(100vw-64px)]")}>
          {toolsCollapsed ? <div className="flex w-12 justify-center pt-2"><Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label="Expand Tools Panel" onClick={() => setToolsCollapsed(false)}><ToolsPanelIcon /></Button></TooltipTrigger><TooltipContent side="left">Expand Tools Panel</TooltipContent></Tooltip></div> : <>
          <div role="separator" aria-label="Resize edit panel" aria-orientation="vertical" tabIndex={0} className="absolute -left-1 top-0 z-40 h-full w-2 cursor-col-resize touch-none hover:bg-primary/20 focus-visible:bg-primary/20" onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setEditPanelWidth((width) => Math.max(360, Math.min(window.innerWidth - 64, width + (event.key === 'ArrowLeft' ? 16 : -16)))); } }} onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.dataset.startX = String(event.clientX); event.currentTarget.dataset.startWidth = String(editPanelWidth); }} onPointerMove={(event) => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) return; setEditPanelWidth(Math.max(360, Math.min(window.innerWidth - 64, Number(event.currentTarget.dataset.startWidth) + Number(event.currentTarget.dataset.startX) - event.clientX))); }} onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }} />
          <div className="flex w-12 shrink-0 flex-col border-r border-border">
            <div className="flex justify-center pt-2"><Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label="Collapse Tools Panel" onClick={() => setToolsCollapsed(true)}><ToolsPanelIcon /></Button></TooltipTrigger><TooltipContent side="left">Collapse Tools Panel</TooltipContent></Tooltip></div>
            <ScrollArea className="min-h-0 flex-1"><div className="flex flex-col items-center gap-1 py-2">{TOOLS.map(({ id, label, icon: Icon }) => <Tooltip key={id}><TooltipTrigger asChild><Button variant={activePanel === id ? 'default' : 'ghost'} size="icon" className={activePanel === id ? undefined : 'hover:bg-muted'} onClick={() => { setActivePanel(id); setActiveKind(null); }} aria-label={label}>{id === 'luka' ? <LukaIcon size={22} bare glow /> : <Icon />}</Button></TooltipTrigger><TooltipContent side="left">{label}</TooltipContent></Tooltip>)}</div></ScrollArea>
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
          {activePanel === 'luka' ? <div className="pdf-edit-panel-content min-w-0 flex-1">{panelContent}</div> : <ScrollArea className="pdf-edit-panel-scroll min-h-0 flex-1 min-w-0 flex-1"><div className={cn("pdf-edit-panel-content min-w-0", activePanel === 'calculations' ? "p-4" : "p-3")}>
            {panelContent}</div></ScrollArea>}
          </div></>}
        </aside>}
      </div>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this PDF?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes “{document.name}” and all of its saved versions from the engagement. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={deleting} onClick={(event) => { event.preventDefault(); void handleDeleteDocument(); }}>
              {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />}Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AttachmentPreviewModal attachment={attachmentPreview} onClose={() => setAttachmentPreview(null)} />
      <PdfSignatureDialog
        open={!!signatureDialog}
        editingAnnotation={signatureDialog?.isEdit ? signatureDialog.annotation : null}
        defaultName={currentMentionUser.name}
        defaultDate={new Date().toISOString().slice(0, 10)}
        onClose={() => setSignatureDialog(null)}
        onSubmit={confirmSignature}
      />
      <PdfAddLinkDialog
        open={pendingAnnotation?.kind === 'link' || pendingAnnotation?.kind === 'trial-balance'}
        engagementId={engagementId ?? ''}
        trialBalanceAccounts={trialBalanceAccounts}
        selectedTbCell={selectedTbCell}
        onClose={() => { setPendingAnnotation(null); setPendingValue(''); }}
        onSelectWebUrl={(url) => confirmStructuredLink({}, url)}
        onSelectAttachment={(attachment) => confirmStructuredLink({ attachment }, attachment.name)}
        onSelectEngagementLink={(link: PdfEngagementLink, label: string) => confirmStructuredLink({ engagementLink: link }, label)}
        onSelectTrialBalanceGeneral={() => confirmStructuredLink({ trialBalanceGeneral: true }, 'Trial Balance')}
        onSelectTrialBalanceAccount={confirmTrialBalanceAccount}
      />
      <Dialog open={!!pendingAnnotation && pendingAnnotation.kind !== 'link' && pendingAnnotation.kind !== 'trial-balance'} onOpenChange={(open) => { if (!open) { setPendingAnnotation(null); setPendingValue(''); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{pendingAnnotation?.kind === 'comment' ? 'Comment' : 'Text'}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={pendingValue}
            onChange={(event) => setPendingValue(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); confirmPendingAnnotation(); } }}
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => { setPendingAnnotation(null); setPendingValue(''); }}>Cancel</Button>
            <Button disabled={!pendingValue.trim()} onClick={confirmPendingAnnotation}>Add</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>

  );
}

const LINK_TYPE_META: Record<PdfLinkType, { icon: React.ElementType; label: string }> = {
  web: { icon: Globe, label: 'Web URL link' },
  document: { icon: FileText, label: 'Document link' },
  'file-attachment': { icon: Paperclip, label: 'File attachment' },
  engagement: { icon: ClipboardCheck, label: 'Engagement link' },
  'lead-sheet': { icon: BookOpen, label: 'Lead sheet link' },
  'trial-balance': { icon: Landmark, label: 'Trial balance link' },
};

const KIND_ICONS: Record<string, React.ElementType> = {
  highlight: Highlighter, underline: Underline, strikeout: Strikethrough, freehand: Pen,
  text: TextBoxIcon, squiggly: SquigglyIcon, callout: MessageSquareText, rectangle: Square, circle: Circle, arrow: ArrowUpRight,
  signature: Signature, comment: MessageSquare, link: Link2, 'trial-balance': Landmark, redaction: Square,
  image: Image, calculation: Calculator,
};

function AnnotationRow({ item, selected, onSelect, onRename, onDelete, onColor }: { item: PdfAnnotation; selected?: boolean; onSelect?: () => void; onRename?: (label: string) => void; onDelete: () => void; onColor?: (color: string) => void }) {
  const [renaming, setRenaming] = useState(false);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState(item.label ?? item.value ?? '');
  const isLinkRow = item.kind === 'link' || item.kind === 'trial-balance';
  const linkType = isLinkRow ? inferPdfLinkType(item) : null;
  const KindIcon = linkType ? LINK_TYPE_META[linkType].icon : KIND_ICONS[item.kind] ?? MousePointer2;
  const linkTypeLabel = linkType ? LINK_TYPE_META[linkType].label : undefined;
  const stopRowClick = isLinkRow;
  return (
    <div className={cn('rounded-[8px] border bg-background px-2 py-2', selected ? 'border-primary' : 'border-border')} onClick={onSelect}>
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-border" style={{ color: item.color }} title={linkTypeLabel} aria-label={linkTypeLabel} aria-hidden={!linkTypeLabel}>
          <KindIcon className="h-3.5 w-3.5" />
        </span>
        {renaming ? (
          <Input
            autoFocus
            value={draft}
            onClick={(event) => { if (stopRowClick) event.stopPropagation(); }}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => { onRename?.(draft.trim()); setRenaming(false); }}
            onKeyDown={(event) => { if (event.key === 'Enter') { onRename?.(draft.trim()); setRenaming(false); } }}
            className="h-7 flex-1 text-xs"
          />
        ) : (
          <button type="button" className="flex-1 truncate text-left text-xs font-medium text-foreground" onDoubleClick={() => setRenaming(true)}>
            p.{item.page} {item.kind === 'signature' ? formatSignatureListTitle(item) : (item.label || item.value || item.kind)}
          </button>
        )}
        {onColor && (
          <button
            type="button"
            aria-label="Change colour"
            onClick={(event) => { if (stopRowClick) event.stopPropagation(); setPicking((current) => !current); }}
            className="h-5 w-5 shrink-0 rounded-[5px] border border-border"
            style={{ backgroundColor: item.color }}
          />
        )}
        {onRename && <Button variant="ghost" size="icon-sm" onClick={(event) => { if (stopRowClick) event.stopPropagation(); setRenaming(true); }} aria-label="Rename"><Pencil /></Button>}
        <Button variant="ghost" size="icon-sm" onClick={(event) => { if (stopRowClick) event.stopPropagation(); onDelete(); }} aria-label="Delete"><Trash2 /></Button>
      </div>
      {picking && onColor && (
        <div className="mt-2 flex gap-2 border-t border-border pt-2" onClick={(event) => { if (stopRowClick) event.stopPropagation(); }}>
          {COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={`Colour ${color}`}
              onClick={() => { onColor(color); setPicking(false); }}
              className={cn('h-5 w-5 rounded-[5px] border', item.color === color ? 'border-primary ring-2 ring-primary/40' : 'border-border')}
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

