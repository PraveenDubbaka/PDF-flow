import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import type { PdfTrialBalanceLink } from '@/lib/pdfTrialBalance';
import type { PdfEngagementLink } from '@/lib/pdfEngagementLinks';
import type { PdfAttachment } from '@/lib/pdfAttachments';
import { normalizeWatermarks } from '@/lib/pdfWatermarks';

export const PDF_BUCKET = 'engagement-pdfs';

export type PdfAnnotationKind = 'highlight' | 'underline' | 'strikeout' | 'squiggly' | 'callout' | 'freehand' | 'text' | 'rectangle' | 'circle' | 'arrow' | 'signature' | 'comment' | 'link' | 'trial-balance' | 'redaction' | 'image' | 'calculation';

export interface PdfBookmark {
  id: string;
  title: string;
  page: number;
}

export interface PdfCalculation {
  id: string;
  title: string;
  page: number;
  values: number[];
  operators?: ('+' | '-' | '×' | '÷')[];
  comments?: string[];
  result: number;
  color: string;
  sources?: (PdfCalcSource | null)[];
  compareTo?: number | null;
  compareSource?: PdfCalcSource | null;
  style?: 'full' | 'result';
  author?: string;
  createdAt?: string;
  resultOverride?: number | null;
  compareLabel?: string;
  resultLabel?: string;
  differenceLabel?: string;
  visibleLines?: boolean[];
  showResult?: boolean;
  showCompare?: boolean;
  showDifference?: boolean;
  includeCompare?: boolean;
  includeDifference?: boolean;
}

export interface PdfCalcSource { page: number; x: number; y: number; width: number; height: number }

export interface PdfDocumentProperties {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
}

export interface PdfCommentReply {
  id: string;
  author: string;
  text: string;
  createdAt: string;
  mentions?: string[];
}

export interface PdfAnnotation {
  id: string;
  kind: PdfAnnotationKind;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  label?: string;
  value?: string;
  points?: { x: number; y: number }[];
  regions?: { x: number; y: number; width: number; height: number }[];
  author?: string;
  createdAt?: string;
  mentions?: string[];
  replies?: PdfCommentReply[];
  resolved?: boolean;
  stampScale?: number;
  trialBalanceLink?: PdfTrialBalanceLink;
  trialBalanceGeneral?: boolean;
  engagementLink?: PdfEngagementLink;
  attachment?: PdfAttachment;
  richText?: string;
  fillColor?: string;
  textColor?: string;
  fixedHeight?: boolean;
  /** Text boxes and callouts only: hide the border while keeping `color` for re-enabling it. */
  noBorder?: boolean;
  /** Text boxes only: the box width and height follow the typed text until the user resizes it. */
  autoFit?: boolean;
  signerLabel?: string;
  signedDate?: string;
  signatureMode?: 'draw' | 'type' | 'upload';
  signatureImage?: string;
  signatureText?: string;
  signatureFont?: string;
  inkColor?: string;
  signerName?: string;
  signerRole?: string;
}

export interface PdfWatermark {
  id: string;
  text: string;
  opacity: number;
  rotation: number;
  fontSize: number;
  color: string;
  pages?: number[];
}

export interface PdfHistoryEntry {
  id: string;
  kind: PdfAnnotationKind | 'page' | 'document' | 'version';
  title: string;
  page: number;
  author: string;
  createdAt: string;
  color: string;
  targetId?: string;
}

export interface PdfEditState {
  history?: PdfHistoryEntry[];
  annotations: PdfAnnotation[];
  pageOrder: number[];
  rotations: Record<string, number>;
  bookmarks?: PdfBookmark[];
  properties?: PdfDocumentProperties;
  ocrText?: Record<string, string>;
  calculations?: PdfCalculation[];
  watermark?: { text: string; opacity: number; rotation: number; applied: boolean };
  watermarks?: PdfWatermark[];
  sanitize?: boolean;
  optimize?: boolean;
  passwords?: { user: string; owner: string };
  security?: {
    allowPrinting: boolean;
    allowExtraction: boolean;
    allowModification: boolean;
    allowAnnotations: boolean;
  };
}

export interface PdfDocumentRecord {
  id: string;
  owner_id: string;
  engagement_id: string;
  node_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  current_version: number;
  edit_state: PdfEditState;
  created_at: string;
  updated_at: string;
}

export const emptyPdfEditState = (): PdfEditState => ({
  history: [],
  annotations: [],
  pageOrder: [],
  rotations: {},
  bookmarks: [],
  properties: { title: '', author: '', subject: '', keywords: '', creator: '' },
  ocrText: {},
  calculations: [],
  watermarks: [],
  security: {
    allowPrinting: true,
    allowExtraction: false,
    allowModification: false,
    allowAnnotations: true,
  },
});

export function resolveCalcLabel(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

export function getEditStateWatermarks(
  state: Pick<PdfEditState, 'watermark' | 'watermarks'>,
  allPages?: number[],
): PdfWatermark[] {
  if (state.watermarks !== undefined) return normalizeWatermarks(state.watermarks, allPages);
  if (state.watermark?.applied && state.watermark.text.trim()) {
    return normalizeWatermarks([{
      id: 'legacy-watermark',
      text: state.watermark.text,
      opacity: Number.isFinite(state.watermark.opacity) ? state.watermark.opacity : 0.3,
      rotation: Number.isFinite(state.watermark.rotation) ? state.watermark.rotation : 45,
      fontSize: 48,
      color: '#595959',
    }], allPages);
  }
  return [];
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const requireUser = async () => {
  const { data } = await supabase.auth.getUser();
  if (data.user) return data.user;
  const { data: anon, error: anonError } = await supabase.auth.signInAnonymously();
  if (anonError || !anon.user) throw new Error('Secure storage is unavailable right now. Please try again.');
  return anon.user;
};

export async function uploadEngagementPdf(file: File, engagementId: string, nodeId: string, displayName: string) {
  const user = await requireUser();
  const documentId = crypto.randomUUID();
  const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '-');
  const storagePath = `${user.id}/${engagementId}/${documentId}/v1-${cleanName}`;
  const editState = emptyPdfEditState();

  const { error: uploadError } = await supabase.storage.from(PDF_BUCKET).upload(storagePath, file, {
    contentType: 'application/pdf',
    upsert: false,
  });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase.from('engagement_pdf_documents').insert({
    id: documentId,
    owner_id: user.id,
    engagement_id: engagementId,
    node_id: nodeId,
    name: displayName,
    mime_type: file.type || 'application/pdf',
    size_bytes: file.size,
    storage_path: storagePath,
    edit_state: editState as unknown as Json,
  } as never).select().single();

  if (error) {
    await supabase.storage.from(PDF_BUCKET).remove([storagePath]);
    throw error;
  }

  const { error: versionError } = await supabase.from('engagement_pdf_versions').insert({
    document_id: documentId,
    owner_id: user.id,
    version_number: 1,
    storage_path: storagePath,
    edit_state: editState as unknown as Json,
  } as never);
  if (versionError) throw versionError;
  return data as unknown as PdfDocumentRecord;
}

export async function getPdfDocument(documentId: string) {
  if (!UUID_PATTERN.test(documentId)) {
    throw new Error('This file was added before secure storage was set up, so its contents are not stored. Please upload the PDF again.');
  }
  await requireUser();
  const { data, error } = await supabase.from('engagement_pdf_documents').select('*').eq('id', documentId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('This PDF is no longer available. Please upload it again.');
  return data as unknown as PdfDocumentRecord;
}

export async function getPdfBlobUrl(storagePath: string) {
  const { data, error } = await supabase.storage.from(PDF_BUCKET).download(storagePath);
  if (error) throw error;
  return URL.createObjectURL(data);
}

export async function savePdfVersion(document: PdfDocumentRecord, bytes: Uint8Array, editState: PdfEditState) {
  const user = await requireUser();
  const nextVersion = document.current_version + 1;
  const storagePath = `${user.id}/${document.engagement_id}/${document.id}/v${nextVersion}-${document.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
  const body = new Blob([bytes.slice().buffer], { type: 'application/pdf' });
  const { error: uploadError } = await supabase.storage.from(PDF_BUCKET).upload(storagePath, body, {
    contentType: 'application/pdf',
    upsert: false,
  });
  if (uploadError) throw uploadError;

  const { error: versionError } = await supabase.from('engagement_pdf_versions').insert({
    document_id: document.id,
    owner_id: user.id,
    version_number: nextVersion,
    storage_path: storagePath,
    edit_state: editState as unknown as Json,
  } as never);
  if (versionError) throw versionError;

  const { data, error } = await supabase.from('engagement_pdf_documents').update({
    storage_path: storagePath,
    current_version: nextVersion,
    edit_state: editState as unknown as Json,
    updated_at: new Date().toISOString(),
  } as never).eq('id', document.id).select().single();
  if (error) throw error;
  return data as unknown as PdfDocumentRecord;
}

export async function deletePdfDocument(document: PdfDocumentRecord) {
  const { data: versions } = await supabase.from('engagement_pdf_versions').select('storage_path').eq('document_id', document.id);
  const paths = (versions ?? []).map((version) => version.storage_path);
  if (paths.length) await supabase.storage.from(PDF_BUCKET).remove(paths);
  const { error } = await supabase.from('engagement_pdf_documents').delete().eq('id', document.id);
  if (error) throw error;
}
export async function persistPdfEditState(documentId: string, editState: PdfEditState) {
  const { error } = await supabase.from('engagement_pdf_documents').update({
    edit_state: editState as unknown as Json,
    updated_at: new Date().toISOString(),
  } as never).eq('id', documentId);
  if (error) throw error;
}
