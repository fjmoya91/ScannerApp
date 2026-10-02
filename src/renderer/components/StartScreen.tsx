import React, { useRef, useState } from 'react';
import { Upload, FolderPlus, GripVertical, X, FileText, Image as ImageIcon, Play, Loader2 } from 'lucide-react';
import clsx from 'clsx';

interface StartScreenProps {
    busy: boolean;
    onOpen: (paths: string[], name: string) => void;
}

const baseName = (p: string) => p.split(/[\\/]/).pop() || p;
const isImage = (p: string) => /\.(jpe?g|png|bmp|tiff?)$/i.test(p);

export const StartScreen: React.FC<StartScreenProps> = ({ busy, onOpen }) => {
    const [files, setFiles] = useState<string[]>([]);
    const [dragActive, setDragActive] = useState(false);
    const dragged = useRef<number | null>(null);
    const [draggedIndex, setDraggedIndex] = useState<number | null>(null);

    const add = (paths: string[]) => {
        const clean = paths.filter(Boolean);
        setFiles(prev => [...prev, ...clean.filter(p => !prev.includes(p))]);
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setDragActive(false);
        const paths = Array.from(e.dataTransfer.files)
            .map(f => (f as any).path as string)
            .filter(p => p && /\.(pdf|docx?|jpe?g|png|bmp|tiff?)$/i.test(p));
        add(paths);
    };

    const browse = async () => {
        const paths = await window.api.selectFiles();
        add(paths);
    };

    const move = (from: number, to: number) => {
        if (from === to) return;
        setFiles(prev => {
            const next = [...prev];
            const [item] = next.splice(from, 1);
            next.splice(to, 0, item);
            return next;
        });
        dragged.current = to;
        setDraggedIndex(to);
    };

    const open = () => {
        if (files.length === 0) return;
        onOpen(files, baseName(files[0]).replace(/\.[^/.]+$/, ''));
    };

    return (
        <div className="max-w-3xl mx-auto">
            <div
                onDrop={handleDrop}
                onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                onDragLeave={() => setDragActive(false)}
                onClick={browse}
                className={clsx(
                    "border-2 border-dashed rounded-3xl h-64 flex flex-col items-center justify-center",
                    "transition-all duration-300 cursor-pointer group",
                    dragActive
                        ? "border-blue-500 bg-blue-50 scale-[1.01]"
                        : "border-slate-300 bg-white hover:border-blue-400 hover:shadow-lg"
                )}
            >
                <div className={clsx(
                    "p-4 rounded-full mb-4 transition-colors",
                    dragActive ? "bg-blue-100 text-blue-600" : "bg-slate-50 text-slate-400 group-hover:text-blue-500"
                )}>
                    {dragActive ? <FolderPlus className="w-11 h-11" /> : <Upload className="w-11 h-11" />}
                </div>
                <p className="text-xl font-semibold text-slate-700">
                    {dragActive ? "¡Suelta los archivos!" : "Arrastra aquí tus PDF, Word o fotos"}
                </p>
                <p className="text-sm text-slate-400 mt-1">
                    o haz clic para buscarlos · se unirán en un solo documento
                </p>
            </div>

            {files.length > 0 && (
                <div className="mt-8 animate-in fade-in slide-in-from-bottom-3">
                    <div className="flex items-center justify-between mb-3 px-1">
                        <h2 className="text-sm font-bold text-slate-400 uppercase tracking-widest">
                            Orden del documento ({files.length})
                        </h2>
                        <button
                            onClick={() => setFiles([])}
                            className="text-xs font-semibold text-red-400 hover:text-red-600 hover:underline"
                        >
                            Quitar todos
                        </button>
                    </div>

                    {files.length > 1 && (
                        <p className="text-xs text-blue-600 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2 mb-3 text-center font-medium">
                            Arrastra los archivos para elegir en qué orden se unirán.
                        </p>
                    )}

                    <div className="space-y-2">
                        {files.map((path, index) => (
                            <div
                                key={path}
                                draggable
                                onDragStart={() => { dragged.current = index; setDraggedIndex(index); }}
                                onDragEnter={() => dragged.current !== null && move(dragged.current, index)}
                                onDragOver={(e) => e.preventDefault()}
                                onDragEnd={() => { dragged.current = null; setDraggedIndex(null); }}
                                className={clsx(
                                    "flex items-center gap-3 p-3 bg-white rounded-xl border transition-all",
                                    "cursor-grab active:cursor-grabbing hover:border-blue-300 hover:shadow-sm",
                                    draggedIndex === index ? "opacity-40 border-blue-400" : "border-slate-100"
                                )}
                            >
                                <GripVertical className="w-4 h-4 text-slate-300 shrink-0" />
                                <span className="w-6 h-6 flex items-center justify-center rounded-full bg-blue-50 text-blue-600 text-xs font-bold shrink-0">
                                    {index + 1}
                                </span>
                                {isImage(path)
                                    ? <ImageIcon className="w-4 h-4 text-emerald-500 shrink-0" />
                                    : <FileText className="w-4 h-4 text-red-500 shrink-0" />}
                                <span className="flex-1 text-sm text-slate-700 truncate" title={path}>
                                    {baseName(path)}
                                </span>
                                <button
                                    onClick={() => setFiles(prev => prev.filter(p => p !== path))}
                                    className="p-1.5 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-full transition-colors"
                                    title="Quitar"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        ))}
                    </div>

                    <div className="flex justify-center pt-7">
                        <button
                            onClick={open}
                            disabled={busy}
                            className={clsx(
                                "flex items-center gap-3 px-10 py-4 rounded-2xl font-bold text-lg transition-all shadow-xl",
                                busy
                                    ? "bg-slate-100 text-slate-400 cursor-not-allowed shadow-none"
                                    : "bg-blue-600 hover:bg-blue-500 text-white shadow-blue-300/50 hover:scale-105 active:scale-95"
                            )}
                        >
                            {busy
                                ? <Loader2 className="w-6 h-6 animate-spin" />
                                : <Play className="w-6 h-6 fill-current" />}
                            <span>Abrir documento</span>
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};
