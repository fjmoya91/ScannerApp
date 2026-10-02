import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2, RotateCw, RotateCcw, GripVertical, Check, Undo2, Loader2 } from 'lucide-react';
import clsx from 'clsx';
import { DocPage } from '../types';

interface PagesToolProps {
    pages: DocPage[];
    busy: boolean;
    onApply: (plan: { index: number; rotate: number }[]) => void;
    onAddFiles: () => void;
}

interface Slot {
    key: string;
    index: number;   // page in the current document
    rotate: number;  // extra rotation the user asked for
}

const build = (pages: DocPage[]): Slot[] =>
    pages.map(p => ({ key: `p${p.index}`, index: p.index, rotate: 0 }));

export const PagesTool: React.FC<PagesToolProps> = ({ pages, busy, onApply, onAddFiles }) => {
    const [slots, setSlots] = useState<Slot[]>(() => build(pages));
    const [selected, setSelected] = useState<string[]>([]);
    const [draggedKey, setDraggedKey] = useState<string | null>(null);
    const dragged = useRef<string | null>(null);

    // A new version of the document arrived: start over from it
    useEffect(() => {
        setSlots(build(pages));
        setSelected([]);
    }, [pages]);

    const dirty = useMemo(() => {
        if (slots.length !== pages.length) return true;
        return slots.some((s, i) => s.index !== i || s.rotate !== 0);
    }, [slots, pages.length]);

    const toggle = (key: string) => {
        setSelected(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
    };

    const targets = (key: string) => (selected.includes(key) ? selected : [key]);

    const remove = (key: string) => {
        const keys = targets(key);
        setSlots(prev => prev.filter(s => !keys.includes(s.key)));
        setSelected([]);
    };

    const rotate = (key: string, degrees: number) => {
        const keys = targets(key);
        setSlots(prev => prev.map(s =>
            keys.includes(s.key) ? { ...s, rotate: (s.rotate + degrees + 360) % 360 } : s));
    };

    const onDragEnter = (key: string) => {
        const from = dragged.current;
        if (!from || from === key) return;
        setSlots(prev => {
            const fromIndex = prev.findIndex(s => s.key === from);
            const toIndex = prev.findIndex(s => s.key === key);
            if (fromIndex === -1 || toIndex === -1) return prev;
            const next = [...prev];
            const [moved] = next.splice(fromIndex, 1);
            next.splice(toIndex, 0, moved);
            return next;
        });
    };

    const thumbOf = (index: number) => pages.find(p => p.index === index)?.thumb ?? null;

    return (
        <div>
            <div className="flex items-center justify-between mb-5 flex-wrap gap-3">
                <div>
                    <h2 className="text-lg font-bold text-slate-800">Páginas</h2>
                    <p className="text-xs text-slate-400">
                        Arrastra para reordenar · clic para seleccionar varias · gira o elimina
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    {selected.length > 0 && (
                        <>
                            <button
                                onClick={() => rotate(selected[0], -90)}
                                className="flex items-center gap-1.5 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-full transition-colors"
                            >
                                <RotateCcw className="w-3.5 h-3.5" /> Girar
                            </button>
                            <button
                                onClick={() => remove(selected[0])}
                                className="flex items-center gap-1.5 text-xs font-bold text-white bg-red-500 hover:bg-red-600 px-3 py-2 rounded-full transition-colors shadow-sm"
                            >
                                <Trash2 className="w-3.5 h-3.5" /> Eliminar {selected.length}
                            </button>
                        </>
                    )}
                    <button
                        onClick={onAddFiles}
                        className="flex items-center gap-1.5 text-xs font-bold text-amber-700 bg-amber-100 hover:bg-amber-200 px-3 py-2 rounded-full transition-colors"
                    >
                        <Plus className="w-3.5 h-3.5" /> Añadir archivos
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {slots.map((slot, position) => {
                    const isSelected = selected.includes(slot.key);
                    return (
                        <div
                            key={slot.key}
                            draggable
                            onDragStart={() => { dragged.current = slot.key; setDraggedKey(slot.key); }}
                            onDragEnter={() => onDragEnter(slot.key)}
                            onDragOver={(e) => e.preventDefault()}
                            onDragEnd={() => { dragged.current = null; setDraggedKey(null); }}
                            onClick={() => toggle(slot.key)}
                            className={clsx(
                                "group relative rounded-xl overflow-hidden border-2 bg-white cursor-pointer transition-all",
                                draggedKey === slot.key && "opacity-40 scale-95",
                                isSelected
                                    ? "border-amber-500 ring-4 ring-amber-100"
                                    : "border-slate-200 hover:border-amber-400 hover:shadow-lg"
                            )}
                        >
                            <div className="h-44 bg-slate-50 flex items-center justify-center overflow-hidden">
                                {thumbOf(slot.index)
                                    ? <img
                                        src={thumbOf(slot.index)!}
                                        alt={`Página ${position + 1}`}
                                        draggable={false}
                                        style={{ transform: `rotate(${slot.rotate}deg)` }}
                                        className="max-h-44 max-w-full object-contain select-none transition-transform duration-300"
                                    />
                                    : <Loader2 className="w-6 h-6 text-slate-300 animate-spin" />}
                            </div>

                            <div className="absolute top-1.5 left-1.5 bg-slate-900/70 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                                {position + 1}
                            </div>

                            <div className="absolute top-1.5 right-1.5 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                <button
                                    onClick={(e) => { e.stopPropagation(); rotate(slot.key, 90); }}
                                    className="p-1 bg-white/90 text-slate-500 hover:text-amber-600 rounded-full shadow-sm"
                                    title="Girar 90°"
                                >
                                    <RotateCw className="w-3.5 h-3.5" />
                                </button>
                                <button
                                    onClick={(e) => { e.stopPropagation(); remove(slot.key); }}
                                    className="p-1 bg-white/90 text-slate-500 hover:text-red-600 rounded-full shadow-sm"
                                    title="Eliminar página"
                                >
                                    <Trash2 className="w-3.5 h-3.5" />
                                </button>
                            </div>

                            <div className="absolute bottom-0 inset-x-0 bg-white/90 backdrop-blur-sm px-2 py-1 flex items-center gap-1 border-t border-slate-100">
                                <GripVertical className="w-3 h-3 text-slate-300 shrink-0" />
                                <span className="text-[9px] text-slate-500">
                                    original {slot.index + 1}{slot.rotate ? ` · ${slot.rotate}°` : ''}
                                </span>
                            </div>
                        </div>
                    );
                })}
            </div>

            {slots.length === 0 && (
                <p className="text-center text-sm text-red-500 mt-6">
                    Has quitado todas las páginas. Deshaz los cambios o vuelve a añadir alguna.
                </p>
            )}

            {dirty && (
                <div className="sticky bottom-4 mt-8 flex justify-center gap-3 animate-in fade-in slide-in-from-bottom-3">
                    <button
                        onClick={() => { setSlots(build(pages)); setSelected([]); }}
                        className="flex items-center gap-2 px-5 py-3 rounded-2xl font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 shadow-lg transition-all"
                    >
                        <Undo2 className="w-4 h-4" /> Descartar
                    </button>
                    <button
                        onClick={() => onApply(slots.map(s => ({ index: s.index, rotate: s.rotate })))}
                        disabled={busy || slots.length === 0}
                        className={clsx(
                            "flex items-center gap-2 px-7 py-3 rounded-2xl font-bold text-white shadow-xl transition-all",
                            busy || slots.length === 0
                                ? "bg-slate-300 cursor-not-allowed"
                                : "bg-amber-500 hover:bg-amber-400 shadow-amber-300/50 hover:scale-105 active:scale-95"
                        )}
                    >
                        {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
                        Aplicar cambios
                    </button>
                </div>
            )}
        </div>
    );
};
