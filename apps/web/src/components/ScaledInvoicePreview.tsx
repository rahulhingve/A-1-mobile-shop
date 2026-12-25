import React, { useEffect, useRef, useState } from 'react';
import type { PaperSize } from '@pos/shared';

interface Props {
  paperSize: PaperSize;
  children: React.ReactNode;
}

/**
 * Displays a full-resolution A4 (740px) or A5 (522px) print invoice cleanly on narrow mobile
 * screens by scaling proportionally to fit container width without squishing tables or columns.
 * In `@media print`, CSS resets transform/dimensions to 1:1 full print resolution!
 */
export const ScaledInvoicePreview: React.FC<Props> = ({ paperSize, children }) => {
  const nativeWidth = paperSize === 'A5' ? 522 : 740;
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [contentHeight, setContentHeight] = useState<number | null>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const recalc = () => {
      const available = outer.clientWidth;
      const nextScale = available > 0 && available < nativeWidth ? available / nativeWidth : 1;
      setScale(nextScale);
      const h = inner.scrollHeight || inner.offsetHeight;
      if (h > 0) setContentHeight(h);
    };

    recalc();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => recalc());
      ro.observe(outer);
      ro.observe(inner);
    }
    window.addEventListener('resize', recalc);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', recalc);
    };
  }, [nativeWidth]);

  const scaledWidth = Math.round(nativeWidth * scale);
  const scaledHeight = contentHeight ? Math.ceil(contentHeight * scale) : undefined;

  return (
    <div ref={outerRef} className="scaled-invoice-outer mx-auto w-full max-w-[210mm]">
      <div
        className="scaled-invoice-frame mx-auto overflow-hidden"
        style={{
          width: scale < 1 ? `${scaledWidth}px` : '100%',
          height: scale < 1 && scaledHeight ? `${scaledHeight}px` : 'auto',
        }}
      >
        <div
          ref={innerRef}
          className="scaled-invoice-inner"
          style={
            scale < 1
              ? {
                  width: `${nativeWidth}px`,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                }
              : undefined
          }
        >
          {children}
        </div>
      </div>
    </div>
  );
};
