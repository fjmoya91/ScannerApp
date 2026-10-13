import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface PageNavProps {
    pageIndex: number;
    pageCount: number;
    onPageChange: (index: number) => void;
    /** En la barra del editor, sin la palabra «Página» y más estrecho. */
    compact?: boolean;
}

/**
 * Ir a una página: escribiendo su número (Intro o al salir del campo), con las
 * flechas de una en una, o de un salto a la primera y a la última. En un
 * documento de veinte páginas que se firma en la última, pasar de una en una
 * era un suplicio.
 */
export const PageNav: React.FC<PageNavProps> = ({ pageIndex, pageCount, onPageChange, compact }) => {
    const [draft, setDraft] = useState(String(pageIndex + 1));

    useEffect(() => { setDraft(String(pageIndex + 1)); }, [pageIndex]);

    const go = (index: number) => {
        const target = Math.min(Math.max(0, index), Math.max(0, pageCount - 1));
        setDraft(String(target + 1));
        if (target !== pageIndex) onPageChange(target);
    };

    const commit = () => {
        const n = parseInt(draft, 10);
        if (Number.isFinite(n)) go(n - 1);
        else setDraft(String(pageIndex + 1));
    };

    const button = "p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent";
    const many = pageCount > 2;

    return (
        <div className="flex items-center gap-0.5">
            {many && (
                <button onClick={() => go(0)} disabled={pageIndex <= 0} className={button} title="Primera página">
                    <ChevronsLeft className="w-4 h-4" />
                </button>
            )}
            <button onClick={() => go(pageIndex - 1)} disabled={pageIndex <= 0} className={button} title="Página anterior">
                <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="flex items-center gap-1 text-xs font-semibold text-slate-600 px-1 whitespace-nowrap">
                {!compact && 'Página'}
                <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ''))}
                    onFocus={(e) => e.target.select()}
                    onBlur={commit}
                    onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                            commit();
                            (e.target as HTMLInputElement).blur();
                        } else if (e.key === 'Escape') {
                            setDraft(String(pageIndex + 1));
                            (e.target as HTMLInputElement).blur();
                        }
                    }}
                    inputMode="numeric"
                    aria-label="Número de página"
                    title="Escribe el número de página y pulsa Intro"
                    className="w-10 text-center tabular-nums border border-slate-200 rounded-md py-0.5 focus:border-sky-400 focus:outline-none bg-white"
                />
                {compact ? '/' : 'de'} {pageCount}
            </span>
            <button onClick={() => go(pageIndex + 1)} disabled={pageIndex >= pageCount - 1} className={button} title="Página siguiente">
                <ChevronRight className="w-4 h-4" />
            </button>
            {many && (
                <button onClick={() => go(pageCount - 1)} disabled={pageIndex >= pageCount - 1} className={button} title="Última página">
                    <ChevronsRight className="w-4 h-4" />
                </button>
            )}
        </div>
    );
};
