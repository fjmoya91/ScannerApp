import React, { useState, useRef, useEffect } from 'react';
import { ChevronLeft, ChevronRight, Check, MousePointer2 } from 'lucide-react';
import clsx from 'clsx';

interface PdfPreviewProps {
    previews: string[];
    onPositionSelected: (pageIndex: number, coords: { x: number, y: number }) => void;
    currentPosition?: { pageIndex: number, x: number, y: number } | null;
}

export const PdfPreview: React.FC<PdfPreviewProps> = ({ previews, onPositionSelected, currentPosition }) => {
    const [currentPage, setCurrentPage] = useState(previews.length - 1); // Default to last page
    const containerRef = useRef<HTMLDivElement>(null);

    const handlePageClick = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width;
        const y = (e.clientY - rect.top) / rect.height;
        onPositionSelected(currentPage, { x, y });
    };

    return (
        <div className="bg-slate-100 rounded-3xl p-6 border-2 border-slate-200">
            <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                    <MousePointer2 className="w-4 h-4" />
                    Posición de la firma (Haz clic en el documento)
                </h3>
                <div className="flex items-center gap-2 bg-white px-3 py-1 rounded-full shadow-sm border border-slate-200">
                    <button
                        onClick={() => setCurrentPage(p => Math.max(0, p - 1))}
                        disabled={currentPage === 0}
                        className="p-1 hover:bg-slate-50 disabled:opacity-30 rounded-full transition-colors"
                    >
                        <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-bold text-slate-600 min-w-[3rem] text-center">
                        Página {currentPage + 1} / {previews.length}
                    </span>
                    <button
                        onClick={() => setCurrentPage(p => Math.min(previews.length - 1, p + 1))}
                        disabled={currentPage === previews.length - 1}
                        className="p-1 hover:bg-slate-50 disabled:opacity-30 rounded-full transition-colors"
                    >
                        <ChevronRight className="w-4 h-4" />
                    </button>
                </div>
            </div>

            <div
                ref={containerRef}
                onClick={handlePageClick}
                className="relative cursor-crosshair bg-white shadow-2xl rounded-lg overflow-hidden border border-slate-300 mx-auto max-w-[500px] transition-all duration-300 hover:shadow-indigo-100"
            >
                <img
                    src={previews[currentPage]}
                    alt={`Preview Page ${currentPage + 1}`}
                    className="w-full h-auto select-none"
                    draggable={false}
                />

                {currentPosition && currentPosition.pageIndex === currentPage && (
                    <div
                        className="absolute w-12 h-6 border-2 border-indigo-600 bg-indigo-500/20 backdrop-blur-[1px] -translate-x-1/2 -translate-y-1/2 pointer-events-none flex items-center justify-center rounded shadow-sm"
                        style={{
                            left: `${currentPosition.x * 100}%`,
                            top: `${currentPosition.y * 100}%`
                        }}
                    >
                        <div className="w-1 h-1 bg-indigo-600 rounded-full animate-ping" />
                        <span className="text-[8px] font-bold text-indigo-700 absolute -top-4 whitespace-nowrap bg-white px-1 rounded border border-indigo-200 shadow-sm">
                            Firma aquí
                        </span>
                    </div>
                )}
            </div>
            <p className="text-[10px] text-slate-400 mt-4 text-center italic">
                * Las firmas se aplican habitualmente en la última página. Haz clic para cambiar la ubicación.
            </p>
        </div>
    );
};
