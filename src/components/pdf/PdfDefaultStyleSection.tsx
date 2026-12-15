import { Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  SYSTEM_ANNOTATION_STYLE_DEFAULTS,
  type PdfAnnotationStyleDefaults,
} from '@/lib/pdfAnnotationDefaults';
import { cn } from '@/lib/utils';
import type { PdfAnnotationKind } from '@/lib/pdfDocuments';

export function PdfDefaultStyleSection({
  colors,
  defaults,
  activeKind,
  canSetFromSelected,
  onChange,
  onSetFromSelected,
}: {
  colors: string[];
  defaults: PdfAnnotationStyleDefaults;
  activeKind: PdfAnnotationKind | null;
  canSetFromSelected: boolean;
  onChange: (patch: Partial<PdfAnnotationStyleDefaults>) => void;
  onSetFromSelected: () => void;
}) {
  const fillSwatches = ['#ffffff', ...colors];
  const borderOnly = activeKind === 'rectangle' || activeKind === 'circle' || activeKind === 'arrow' || activeKind === 'freehand';
  const colourOnly = activeKind === 'highlight' || activeKind === 'underline' || activeKind === 'strikeout' || activeKind === 'squiggly';
  const showTextAndFill = !borderOnly && !colourOnly;

  return (
    <section aria-label="Default colours" className="space-y-2 rounded-[8px] border border-border bg-muted/20 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold text-foreground">Default colours</p>

      </div>

      <div className="space-y-1.5">
        {showTextAndFill && <div className="flex items-center gap-2">
          <span className="w-[74px] shrink-0 text-xs text-foreground">Text colour</span>
          <div className="flex flex-wrap gap-1.5">
            {colors.map((color) => {
              const active = defaults.textColor.toLowerCase() === color.toLowerCase();
              return (
                <button
                  key={color}
                  type="button"
                  aria-label={`Default text colour ${color}`}
                  aria-pressed={active}
                  onClick={() => onChange({ textColor: color })}
                  className={cn(
                    'h-5 w-5 rounded-[5px] border',
                    active ? 'border-primary ring-2 ring-primary/40' : 'border-border',
                  )}
                  style={{ backgroundColor: color }}
                />
              );
            })}
          </div>
        </div>}

        <div className="flex items-center gap-2">
          <span className="w-[74px] shrink-0 text-xs text-foreground">{colourOnly ? 'Colour' : 'Border'}</span>
          <div className="flex flex-wrap gap-1.5">
            {showTextAndFill && <button
              type="button"
              aria-label="Default border No border"
              aria-pressed={!!defaults.noBorder}
              title="No border (text boxes and callouts)"
              onClick={() => onChange({ noBorder: true })}
              className={cn(
                'flex h-5 w-5 items-center justify-center rounded-[5px] border bg-background text-foreground',
                defaults.noBorder ? 'border-primary ring-2 ring-primary/40' : 'border-border',
              )}
            >
              <Ban className="h-3 w-3" />
            </button>}
            {colors.map((color) => {
              const active = (!showTextAndFill || !defaults.noBorder) && defaults.borderColor.toLowerCase() === color.toLowerCase();
              return (
                <button
                  key={color}
                  type="button"
                  aria-label={`Default border colour ${color}`}
                  aria-pressed={active}
                  onClick={() => onChange({ borderColor: color, noBorder: false })}
                  className={cn(
                    'h-5 w-5 rounded-[5px] border',
                    active ? 'border-primary ring-2 ring-primary/40' : 'border-border',
                  )}
                  style={{ backgroundColor: color }}
                />
              );
            })}
          </div>
        </div>

        {showTextAndFill && <div className="flex items-center gap-2">
          <span className="w-[74px] shrink-0 text-xs text-foreground">Fill</span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              aria-label="Default fill No fill"
              aria-pressed={defaults.fillColor === null}
              title="No fill"
              onClick={() => onChange({ fillColor: null })}
              className={cn(
                'flex h-5 w-5 items-center justify-center rounded-[5px] border bg-background text-foreground',
                defaults.fillColor === null ? 'border-primary ring-2 ring-primary/40' : 'border-border',
              )}
            >
              <Ban className="h-3 w-3" />
            </button>
            {fillSwatches.map((color) => {
              const active = defaults.fillColor?.toLowerCase() === color.toLowerCase();
              return (
                <button
                  key={color}
                  type="button"
                  aria-label={`Default fill ${color}`}
                  aria-pressed={active}
                  onClick={() => onChange({ fillColor: color })}
                  className={cn(
                    'h-5 w-5 rounded-[5px] border',
                    active ? 'border-primary ring-2 ring-primary/40' : 'border-border',
                  )}
                  style={{ backgroundColor: color }}
                />
              );
            })}
          </div>
        </div>}
      </div>

      {canSetFromSelected && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="h-8 w-full text-[13px]"
          onClick={onSetFromSelected}
        >
          Set as my default
        </Button>
      )}
    </section>
  );
}

export { SYSTEM_ANNOTATION_STYLE_DEFAULTS };