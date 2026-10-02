import React, { useState } from 'react';
import { Save, Image as ImageIcon, ScanLine, FolderOpen, Loader2 } from 'lucide-react';
import clsx from 'clsx';

interface ExportToolProps {
    pageCount: number;
    busy: boolean;
    lastOutput: string | null;
    onSave: () => void;
    onExportImages: (dpi: number, format: 'jpg' | 'png') => void;
    onRasterize: (dpi: number) => void;
}

export const ExportTool: React.FC<ExportToolProps> = ({
    pageCount, busy, lastOutput, onSave, onExportImages, onRasterize,
}) => {
    const [dpi, setDpi] = useState(200);
    const [format, setFormat] = useState<'jpg' | 'png'>('jpg');
    const [scanDpi, setScanDpi] = useState(200);

    const card = "bg-white rounded-2xl border border-slate-200 p-6";

    return (
        <div className="max-w-3xl mx-auto space-y-5">
            <div className={card}>
                <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-1">
                    <Save className="w-4 h-4 text-emerald-600" /> Guardar el documento
                </h3>
                <p className="text-xs text-slate-500 mb-4">
                    Guarda las {pageCount} páginas en un PDF, con el texto y los vectores intactos.
                </p>
                <button
                    onClick={onSave}
                    disabled={busy}
                    className={clsx(
                        "flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-white transition-all",
                        busy ? "bg-slate-300 cursor-not-allowed"
                            : "bg-emerald-600 hover:bg-emerald-500 shadow-lg shadow-emerald-200 hover:scale-105 active:scale-95"
                    )}
                >
                    {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
                    Guardar como PDF
                </button>
            </div>

            <div className={card}>
                <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-1">
                    <ImageIcon className="w-4 h-4 text-rose-600" /> Exportar como imágenes
                </h3>
                <p className="text-xs text-slate-500 mb-4">
                    Una imagen por página, en su propia carpeta.
                </p>
                <div className="grid sm:grid-cols-2 gap-4 mb-4">
                    <div>
                        <label className="block text-xs font-semibold text-slate-500 mb-1">Calidad</label>
                        <select
                            value={dpi} onChange={(e) => setDpi(Number(e.target.value))}
                            className="w-full border-2 border-slate-200 rounded-xl px-3 py-2 text-sm focus:border-rose-400 focus:outline-none"
                        >
                            <option value={100}>100 DPI · ligero</option>
                            <option value={200}>200 DPI · recomendado</option>
                            <option value={300}>300 DPI · alta calidad</option>
                            <option value={400}>400 DPI · impresión</option>
                        </select>
                    </div>
                    <div>
                        <label className="block text-xs font-semibold text-slate-500 mb-1">Formato</label>
                        <select
                            value={format} onChange={(e) => setFormat(e.target.value as 'jpg' | 'png')}
                            className="w-full border-2 border-slate-200 rounded-xl px-3 py-2 text-sm focus:border-rose-400 focus:outline-none"
                        >
                            <option value="jpg">JPG</option>
                            <option value="png">PNG (sin pérdida)</option>
                        </select>
                    </div>
                </div>
                <button
                    onClick={() => onExportImages(dpi, format)}
                    disabled={busy}
                    className={clsx(
                        "flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-white transition-all",
                        busy ? "bg-slate-300 cursor-not-allowed"
                            : "bg-rose-600 hover:bg-rose-500 shadow-lg shadow-rose-200 hover:scale-105 active:scale-95"
                    )}
                >
                    <ImageIcon className="w-5 h-5" />
                    Exportar a {format.toUpperCase()}
                </button>
            </div>

            <div className={card}>
                <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-1">
                    <ScanLine className="w-4 h-4 text-blue-600" /> Aspecto escaneado
                </h3>
                <p className="text-xs text-slate-500 mb-4">
                    Convierte cada página en una imagen dentro del PDF: nada queda seleccionable ni
                    copiable. <strong>Hazlo al final</strong>, porque después ya no se puede editar el texto.
                </p>
                <div className="flex items-end gap-4">
                    <div className="flex-1 max-w-[200px]">
                        <label className="block text-xs font-semibold text-slate-500 mb-1">Resolución</label>
                        <select
                            value={scanDpi} onChange={(e) => setScanDpi(Number(e.target.value))}
                            className="w-full border-2 border-slate-200 rounded-xl px-3 py-2 text-sm focus:border-blue-400 focus:outline-none"
                        >
                            <option value={150}>150 DPI</option>
                            <option value={200}>200 DPI</option>
                            <option value={300}>300 DPI</option>
                        </select>
                    </div>
                    <button
                        onClick={() => onRasterize(scanDpi)}
                        disabled={busy}
                        className={clsx(
                            "flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-white transition-all",
                            busy ? "bg-slate-300 cursor-not-allowed"
                                : "bg-blue-600 hover:bg-blue-500 shadow-lg shadow-blue-200 hover:scale-105 active:scale-95"
                        )}
                    >
                        <ScanLine className="w-5 h-5" />
                        Digitalizar
                    </button>
                </div>
            </div>

            {lastOutput && (
                <div className="flex items-center justify-between gap-3 bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3">
                    <span className="text-xs text-emerald-800 truncate" title={lastOutput}>
                        Guardado en: {lastOutput}
                    </span>
                    <div className="flex gap-2 shrink-0">
                        <button
                            onClick={() => window.api.openPath(lastOutput)}
                            className="px-3 py-1.5 text-xs font-bold text-emerald-700 bg-white hover:bg-emerald-100 rounded-full transition-colors"
                        >
                            Abrir
                        </button>
                        <button
                            onClick={() => window.api.showInFolder(lastOutput)}
                            className="px-3 py-1.5 text-xs font-bold text-emerald-700 bg-white hover:bg-emerald-100 rounded-full transition-colors flex items-center gap-1"
                        >
                            <FolderOpen className="w-3.5 h-3.5" /> Ver carpeta
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};
