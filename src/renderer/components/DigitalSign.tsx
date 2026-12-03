import React, { useEffect, useRef, useState } from 'react';
import {
    ShieldCheck, KeyRound, FileKey2, RefreshCw, Loader2, Lock, Clock, Check,
    AlertTriangle, FolderOpen, EyeOff, BadgeCheck, Pencil, Plus, Trash2, ImagePlus, X, FileCheck2,
} from 'lucide-react';
import clsx from 'clsx';
import {
    Box, CertificateChoice, CertificateInfo, SignatureStyle, StoreCertificate,
} from '../types';

/**
 * Firmar con certificado, como «Firmar con certificado» de Acrobat.
 *
 * No es la firma manuscrita: aquí no se estampa un dibujo, se SELLA el PDF con
 * un certificado (el de la FNMT, el de representación, un DNIe o un .pfx). El
 * resultado es un fichero nuevo; cualquier cambio posterior en él se nota al
 * abrirlo, y por eso se guarda aparte y el documento de trabajo sigue editable.
 */

/** El de siempre de Acrobat: el nombre en grande y «Firmado digitalmente por…». */
export const STANDARD_STYLE: SignatureStyle = {
    id: 'estandar',
    title: 'Estándar',
    graphic: 'name',
    image: null,
    text: { name: true, date: true, reason: true, location: true, dn: false, labels: true },
};

export interface DigitalOptions {
    cert: CertificateChoice | null;
    /** El nombre que saldrá en el sello, para enseñarlo ya en la página. */
    signer: string | null;
    /** El nombre distintivo del certificado (cn=…, c=ES), por si el estilo lo lleva. */
    dn: string | null;
    reason: string;
    location: string;
    /** Cómo se ve el sello: gráfico y texto. */
    style: SignatureStyle;
    invisible: boolean;
    lock: boolean;
    timestamp: boolean;
}

export const DEFAULT_DIGITAL: DigitalOptions = {
    cert: null, signer: null, dn: null, reason: '', location: '',
    style: STANDARD_STYLE,
    invisible: false, lock: false, timestamp: false,
};

/** Lo que se recuerda entre sesiones. Nunca la contraseña. */
const MEMORY = 'scannerapp.digital';

interface Remembered {
    reason?: string;
    location?: string;
    lock?: boolean;
    timestamp?: boolean;
    thumbprint?: string;
}

export function rememberedDigital(): Remembered {
    try {
        const data = JSON.parse(localStorage.getItem(MEMORY) ?? '{}');
        return {
            reason: typeof data.reason === 'string' ? data.reason : undefined,
            location: typeof data.location === 'string' ? data.location : undefined,
            lock: typeof data.lock === 'boolean' ? data.lock : undefined,
            timestamp: typeof data.timestamp === 'boolean' ? data.timestamp : undefined,
            thumbprint: typeof data.thumbprint === 'string' ? data.thumbprint : undefined,
        };
    } catch {
        return {};
    }
}

function remember(options: DigitalOptions) {
    try {
        // El certificado elegido sólo se pisa al elegir OTRO de Windows: sin
        // nada elegido todavía (al abrir) se conserva el de la última vez.
        const thumbprint = options.cert?.kind === 'store'
            ? options.cert.thumbprint : rememberedDigital().thumbprint;
        localStorage.setItem(MEMORY, JSON.stringify({
            reason: options.reason, location: options.location,
            lock: options.lock, timestamp: options.timestamp, thumbprint,
        }));
    } catch { /* sin memoria, no pasa nada */ }
}

/**
 * Dónde se puso el sello la última vez: el recuadro y la página (la primera,
 * la última o la n.º). «Firmar PDF» lo deja ya puesto, así que un documento
 * del mismo tipo que el anterior se firma con un solo clic.
 */
const PLACEMENT = 'scannerapp.digital.recuadro';

export interface RememberedPlacement { box: Box; page: number; last: boolean }

export function rememberedPlacement(): RememberedPlacement | null {
    try {
        const data = JSON.parse(localStorage.getItem(PLACEMENT) ?? 'null');
        const box = data?.box;
        if (!box || ![box.x0, box.y0, box.x1, box.y1].every((n) => typeof n === 'number')) return null;
        return { box, page: Number(data.page) || 0, last: !!data.last };
    } catch {
        return null;
    }
}

export function rememberPlacement(value: RememberedPlacement) {
    try { localStorage.setItem(PLACEMENT, JSON.stringify(value)); } catch { /* sin memoria */ }
}

/** La página donde va el sello en un documento de `pageCount` páginas. */
export function placementPage(value: RememberedPlacement | null, pageCount: number) {
    if (!value || pageCount < 1) return 0;
    return value.last ? pageCount - 1 : Math.min(value.page, pageCount - 1);
}

/** La fecha como la escribe Acrobat en el sello: 2026.10.13 12:34:56 +02'00' */
export function acrobatDate(when = new Date()) {
    const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
    const offset = -when.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    return `${when.getFullYear()}.${pad(when.getMonth() + 1)}.${pad(when.getDate())} `
        + `${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())} `
        + `${sign}${pad(Math.floor(Math.abs(offset) / 60))}'${pad(Math.abs(offset) % 60)}'`;
}

const day = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString('es-ES');
};

/** «CN=X, SERIALNUMBER=…, C=ES» de Windows, escrito como lo pone Acrobat. */
export const dnOf = (subject?: string | null) =>
    (subject ?? '').replace(/(^|,\s*)([A-Za-z]+)=/g, (_m, sep, key) => `${sep}${key.toLowerCase()}=`) || null;

/**
 * Las líneas de texto del sello, en el mismo orden que las escribe el motor
 * (`_details` en digital_sign.py): nombre, nombre distintivo, motivo,
 * ubicación y fecha.
 */
export function stampLines(style: SignatureStyle, data: {
    signer: string; dn?: string | null; reason?: string; location?: string; date: string;
}) {
    const { text } = style;
    const tag = (label: string) => (text.labels ? label : '');
    const lines: string[] = [];
    if (text.name) {
        if (text.labels) lines.push('Firmado digitalmente por');
        lines.push(data.signer);
    }
    if (text.dn && data.dn) lines.push(tag('DN: ') + data.dn);
    if (text.reason && data.reason?.trim()) lines.push(tag('Motivo: ') + data.reason.trim());
    if (text.location && data.location?.trim()) lines.push(tag('Ubicación: ') + data.location.trim());
    if (text.date) lines.push(tag('Fecha: ') + data.date);
    return lines;
}

/**
 * Lo que va a salir en el sello, aproximado (el de verdad lo dibuja el motor).
 * Usa unidades del contenedor (cqh/cqw): quien lo monte tiene que ponerle
 * `containerType: 'size'` a la caja que lo envuelve.
 */
export const StampPreview: React.FC<{
    style: SignatureStyle;
    signer: string;
    dn?: string | null;
    reason?: string;
    location?: string;
    /** La firma de «A mano», si el estilo la usa. */
    hand?: string | null;
}> = ({ style, signer, dn, reason, location, hand }) => {
    const [now, setNow] = useState(acrobatDate());
    useEffect(() => {
        const timer = window.setInterval(() => setNow(acrobatDate()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    const lines = stampLines(style, { signer, dn, reason, location, date: now });
    const src = style.graphic === 'hand' ? hand : style.graphic === 'image' ? style.image : null;
    let left: 'image' | 'name' | null = style.graphic === 'none' ? null
        : (style.graphic === 'image' || style.graphic === 'hand') ? (src ? 'image' : 'name') : 'name';
    if (!left && !lines.length) left = 'name';
    // Como el motor: con pocas líneas la letra crece (por el alto); con
    // muchas, la limita el ancho de la columna.
    const lineSize = 88 / Math.max(3.2, lines.length + 0.6);
    const lineWidth = 11.4 / Math.max(3, lines.length);

    return (
        <div className="absolute inset-0 flex gap-[3%] p-[3%] pointer-events-none text-slate-900 overflow-hidden"
            style={{ fontFamily: 'Arial, sans-serif' }}>
            {left === 'image' && (
                <div className="flex-1 flex items-center justify-center min-w-0">
                    <img src={src!} alt="" className="max-w-full max-h-full object-contain" />
                </div>
            )}
            {left === 'name' && (
                <div className="flex-1 flex items-center min-w-0 leading-[1.1] break-words"
                    style={{ fontSize: 'min(24cqh, 6.5cqw)' }}>
                    {signer}
                </div>
            )}
            {lines.length > 0 && (
                <div className="flex-1 flex flex-col justify-center min-w-0 leading-[1.18] break-words"
                    style={{ fontSize: `min(${lineSize.toFixed(1)}cqh, ${lineWidth.toFixed(1)}cqw)` }}>
                    {lines.map((line, i) => <span key={i}>{line}</span>)}
                </div>
            )}
        </div>
    );
};

// ---------------------------------------------------------------------------
// El recuadro sobre la página

interface CertBoxProps {
    value: Box | null;
    onChange: (box: Box | null) => void;
    /** Ancho / alto de la página, para que el recuadro por defecto salga apaisado. */
    pageAspect: number;
    options: DigitalOptions;
    /** La firma de «A mano», por si el estilo la pone en el sello. */
    hand: string | null;
}

/**
 * «Arrastre para crear el área de firma»: se dibuja un recuadro sobre la
 * página, o un clic lo pone de un tamaño razonable. Después se mueve
 * arrastrándolo y se cambia de tamaño por la esquina.
 */
export const CertBoxLayer: React.FC<CertBoxProps> = ({ value, onChange, pageAspect, options, hand }) => {
    const layer = useRef<HTMLDivElement>(null);
    const gesture = useRef<{
        kind: 'draw' | 'move' | 'resize'; x: number; y: number; origin: Box | null; moved: boolean;
    } | null>(null);

    const point = (e: { clientX: number; clientY: number }) => {
        const b = layer.current!.getBoundingClientRect();
        return {
            x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)),
            y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)),
        };
    };

    const start = (e: React.PointerEvent, kind: 'draw' | 'move' | 'resize') => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        layer.current?.setPointerCapture(e.pointerId);
        const p = point(e);
        gesture.current = { kind, x: p.x, y: p.y, origin: value, moved: false };
    };

    const move = (e: React.PointerEvent) => {
        const g = gesture.current;
        if (!g) return;
        const p = point(e);
        const dx = p.x - g.x;
        const dy = p.y - g.y;
        if (!g.moved && Math.abs(dx) + Math.abs(dy) < 0.006) return;
        g.moved = true;
        if (g.kind === 'draw') {
            onChange({
                x0: Math.min(g.x, p.x), y0: Math.min(g.y, p.y),
                x1: Math.max(g.x, p.x), y1: Math.max(g.y, p.y),
            });
        } else if (g.kind === 'move' && g.origin) {
            const o = g.origin;
            const w = o.x1 - o.x0;
            const h = o.y1 - o.y0;
            const x0 = Math.min(1 - w, Math.max(0, o.x0 + dx));
            const y0 = Math.min(1 - h, Math.max(0, o.y0 + dy));
            onChange({ x0, y0, x1: x0 + w, y1: y0 + h });
        } else if (g.kind === 'resize' && g.origin) {
            const o = g.origin;
            onChange({
                ...o,
                x1: Math.min(1, Math.max(o.x0 + 0.05, o.x1 + dx)),
                y1: Math.min(1, Math.max(o.y0 + 0.015, o.y1 + dy)),
            });
        }
    };

    const end = (e: React.PointerEvent) => {
        const g = gesture.current;
        gesture.current = null;
        try { layer.current?.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        if (!g) return;
        // Un clic sin arrastrar: un recuadro del tamaño de un sello normal
        // (unos 6 × 1,7 cm en A4), centrado donde se pulsó.
        if (g.kind === 'draw' && !g.moved) {
            const w = 0.34;
            const h = Math.min(0.3, (w * pageAspect) / 3.6);
            const x0 = Math.min(1 - w, Math.max(0, g.x - w / 2));
            const y0 = Math.min(1 - h, Math.max(0, g.y - h / 2));
            onChange({ x0, y0, x1: x0 + w, y1: y0 + h });
        } else if (g.kind === 'draw' && value
            && ((value.x1 - value.x0) < 0.04 || (value.y1 - value.y0) < 0.012)) {
            // Demasiado pequeño para que se lea nada
            onChange(null);
        }
    };

    return (
        <div
            ref={layer}
            className="absolute inset-0 cursor-crosshair"
            onPointerDown={(e) => start(e, 'draw')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
        >
            {value && (
                <div
                    onPointerDown={(e) => start(e, 'move')}
                    className="absolute border-2 border-dashed border-indigo-500 bg-indigo-50/40 cursor-move rounded-sm"
                    style={{
                        left: `${value.x0 * 100}%`, top: `${value.y0 * 100}%`,
                        width: `${(value.x1 - value.x0) * 100}%`,
                        height: `${(value.y1 - value.y0) * 100}%`,
                        containerType: 'size',
                    } as React.CSSProperties}
                    title="Arrastra para moverla; la esquina cambia el tamaño"
                >
                    <StampPreview
                        style={options.style}
                        signer={options.signer ?? 'Nombre del certificado'}
                        dn={options.dn}
                        reason={options.reason}
                        location={options.location}
                        hand={hand}
                    />
                    <span
                        onPointerDown={(e) => start(e, 'resize')}
                        className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-indigo-500 border-2 border-white rounded-full cursor-nwse-resize shadow"
                    />
                </div>
            )}
        </div>
    );
};

// ---------------------------------------------------------------------------
// Configurar estilo de firma

/**
 * Una imagen para el sello, como data URL: reducida si es enorme (el sello
 * mide unos centímetros y el estilo se guarda entero), sin perder la
 * transparencia de un PNG.
 */
async function importGraphic(file: File): Promise<string> {
    const original = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('No se pudo leer esa imagen.'));
        el.src = original;
    });
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (longest <= 900) return original;
    const scale = 900 / longest;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return file.type === 'image/jpeg'
        ? canvas.toDataURL('image/jpeg', 0.92)
        : canvas.toDataURL('image/png');
}

const StyleEditor: React.FC<{
    initial: SignatureStyle;
    signer: string;
    dn: string | null;
    hand: string | null;
    onCancel: () => void;
    onSave: (style: SignatureStyle) => void;
}> = ({ initial, signer, dn, hand, onCancel, onSave }) => {
    const [style, setStyle] = useState<SignatureStyle>(initial);
    const [error, setError] = useState<string | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const set = (change: Partial<SignatureStyle>) => setStyle(s => ({ ...s, ...change }));
    const setText = (key: keyof SignatureStyle['text'], value: boolean) =>
        setStyle(s => ({ ...s, text: { ...s.text, [key]: value } }));

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onCancel]);

    const valid = style.title.trim() && !(style.graphic === 'image' && !style.image);

    return (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-6" onPointerDown={onCancel}>
            <div
                className="bg-white rounded-3xl shadow-2xl w-full max-w-xl max-h-full overflow-auto p-6 space-y-5"
                onPointerDown={(e) => e.stopPropagation()}
            >
                <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-slate-800">Configurar estilo de firma</h2>
                    <button onClick={onCancel} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <label className="block">
                    <span className="text-xs font-bold text-slate-500">Título</span>
                    <input
                        value={style.title}
                        onChange={(e) => set({ title: e.target.value })}
                        placeholder="Por ejemplo: Brokergy con logo"
                        className="mt-1 w-full text-sm border border-slate-200 rounded-xl px-3 py-2 focus:border-indigo-400 focus:outline-none"
                        autoFocus
                    />
                </label>

                <div>
                    <p className="text-xs font-bold text-slate-500 mb-1.5">Vista previa</p>
                    <div className="relative w-full border border-slate-200 rounded-xl bg-white"
                        style={{ aspectRatio: '3.6 / 1', containerType: 'size' } as React.CSSProperties}>
                        <StampPreview
                            style={style}
                            signer={signer}
                            dn={dn}
                            reason="Conforme"
                            location="Tomelloso"
                            hand={hand}
                        />
                    </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-5">
                    <div>
                        <p className="text-xs font-bold text-slate-500 mb-2">Gráfico (a la izquierda)</p>
                        <div className="space-y-1.5">
                            {([
                                { id: 'none', label: 'Sin gráfico' },
                                { id: 'image', label: 'Imagen importada (logo, sello…)' },
                                { id: 'name', label: 'Nombre en grande' },
                                { id: 'hand', label: 'Mi firma manuscrita (de «A mano»)' },
                            ] as const).map(option => (
                                <label key={option.id} className="flex items-center gap-2 text-xs text-slate-600">
                                    <input
                                        type="radio" name="graphic" className="accent-indigo-600"
                                        checked={style.graphic === option.id}
                                        onChange={() => {
                                            set({ graphic: option.id });
                                            if (option.id === 'image' && !style.image) fileRef.current?.click();
                                        }}
                                    />
                                    {option.label}
                                </label>
                            ))}
                        </div>
                        {style.graphic === 'image' && (
                            <button
                                onClick={() => fileRef.current?.click()}
                                className="mt-2 w-full flex items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 hover:border-indigo-400 px-3 py-2 text-left"
                            >
                                {style.image
                                    ? <img src={style.image} alt="" className="h-10 w-10 object-contain" />
                                    : <ImagePlus className="w-5 h-5 text-slate-400" />}
                                <span className="text-[11px] font-semibold text-slate-500">
                                    {style.image ? 'Cambiar imagen…' : 'Elegir imagen (PNG o JPG)…'}
                                </span>
                            </button>
                        )}
                        {style.graphic === 'hand' && !hand && (
                            <p className="mt-2 text-[10px] text-slate-400">
                                Cuando no haya firma en «A mano», saldrá el nombre.
                            </p>
                        )}
                        <input
                            ref={fileRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={async (e) => {
                                const [file] = Array.from(e.target.files ?? []);
                                e.target.value = '';
                                if (!file) return;
                                try {
                                    setError(null);
                                    set({ image: await importGraphic(file), graphic: 'image' });
                                } catch (err: any) {
                                    setError(err?.message ?? 'No se pudo usar esa imagen.');
                                }
                            }}
                        />
                    </div>

                    <div>
                        <p className="text-xs font-bold text-slate-500 mb-2">Texto (a la derecha)</p>
                        <div className="space-y-1.5">
                            {([
                                { key: 'name', label: 'Nombre' },
                                { key: 'date', label: 'Fecha' },
                                { key: 'reason', label: 'Motivo' },
                                { key: 'location', label: 'Ubicación' },
                                { key: 'dn', label: 'Nombre distintivo' },
                                { key: 'labels', label: 'Etiquetas («Firmado digitalmente por», «Fecha:»…)' },
                            ] as const).map(option => (
                                <label key={option.key} className="flex items-center gap-2 text-xs text-slate-600">
                                    <input
                                        type="checkbox" className="accent-indigo-600"
                                        checked={style.text[option.key]}
                                        onChange={(e) => setText(option.key, e.target.checked)}
                                    />
                                    {option.label}
                                </label>
                            ))}
                        </div>
                    </div>
                </div>

                {error && (
                    <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{error}</p>
                )}

                <div className="flex justify-end gap-2 pt-1">
                    <button onClick={onCancel} className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100">
                        Cancelar
                    </button>
                    <button
                        onClick={() => valid && onSave({ ...style, title: style.title.trim() })}
                        disabled={!valid}
                        className="px-5 py-2 rounded-xl text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-300"
                    >
                        Guardar estilo
                    </button>
                </div>
            </div>
        </div>
    );
};

// ---------------------------------------------------------------------------
// El panel

interface PanelProps {
    busy: boolean;
    options: DigitalOptions;
    onChange: (change: Partial<DigitalOptions>) => void;
    placed: boolean;
    /** La firma manuscrita cargada en la otra pestaña, si hay. */
    hand: string | null;
    /** Lo último que dijo el motor de un .pfx: quién es, o por qué no vale. */
    certInfo: (CertificateInfo & { error?: undefined }) | { error: string } | null;
    onCheck: (cert: CertificateChoice) => void;
    onSign: () => void;
    signed: { path: string; signer?: string } | null;
    onOpenOutput: (path: string) => void;
    /**
     * «Firmar PDF»: se guarda solo, junto al original, con este nombre. Sin él,
     * se pregunta dónde con el diálogo de guardar.
     */
    saveName?: string | null;
    /** Ya están cargados el certificado de la última vez y su estilo. */
    onLoaded?: () => void;
}

export const DigitalSignPanel: React.FC<PanelProps> = ({
    busy, options, onChange, placed, hand, certInfo, onCheck, onSign, signed, onOpenOutput,
    saveName, onLoaded,
}) => {
    const [store, setStore] = useState<StoreCertificate[] | null>(null);
    const [loadingStore, setLoadingStore] = useState(false);
    const [source, setSource] = useState<'store' | 'pfx'>('store');
    const [pfxPath, setPfxPath] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    const [checking, setChecking] = useState(false);
    const [styles, setStyles] = useState<SignatureStyle[]>([]);
    const [editing, setEditing] = useState<SignatureStyle | null>(null);
    // El de la última vez, leído ANTES de que nada lo pise al montar.
    const lastThumb = useRef(rememberedDigital().thumbprint);

    const chooseStore = (cert: StoreCertificate) => {
        lastThumb.current = cert.thumbprint;
        onChange({ cert: { kind: 'store', thumbprint: cert.thumbprint }, signer: cert.name, dn: dnOf(cert.subject) });
    };

    const loadStore = async () => {
        setLoadingStore(true);
        try {
            const list = await window.api.listCertificates();
            setStore(list);
            // El que se usó la última vez, si sigue ahí; si no, el primero vigente.
            if (!options.cert || options.cert.kind === 'store') {
                const current = (options.cert as any)?.thumbprint ?? lastThumb.current;
                const pick = list.find(c => c.thumbprint === current && !c.expired)
                    ?? list.find(c => !c.expired);
                if (pick) chooseStore(pick);
            }
        } catch {
            setStore([]);
        } finally {
            setLoadingStore(false);
        }
    };

    useEffect(() => {
        // Los estilos guardados, y el que se usó la última vez.
        const loadStyles = async () => {
            try {
                const data = await window.api.loadSignatureStyles();
                setStyles(data.styles);
                const pick = data.styles.find(s => s.id === data.current);
                if (pick) onChange({ style: pick });
            } catch { /* sin estilos guardados: el estándar */ }
        };
        // «Firmar PDF» firma solo, pero no antes de tener las dos cosas: sin
        // el estilo saldría el sello estándar en vez del de siempre.
        Promise.all([loadStore(), loadStyles()]).finally(() => onLoaded?.());
        // Una vez al abrir el panel.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => { remember(options); }, [options]);

    // La respuesta del motor sobre el .pfx: si vale, queda elegido.
    useEffect(() => {
        if (!checking || !certInfo) return;
        setChecking(false);
        if (!('error' in certInfo && certInfo.error) && pfxPath) {
            const info = certInfo as CertificateInfo;
            onChange({ cert: { kind: 'pfx', path: pfxPath, password }, signer: info.name, dn: info.dn ?? null });
        }
        // Sólo cuando llega la respuesta.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [certInfo]);

    const persist = (list: SignatureStyle[], current: string) => {
        setStyles(list);
        window.api.saveSignatureStyles({ styles: list, current }).catch(() => { /* se pierde al cerrar */ });
    };

    const allStyles = [STANDARD_STYLE, ...styles];
    const isCustom = options.style.id !== STANDARD_STYLE.id;

    const pickStyle = (id: string) => {
        const style = allStyles.find(s => s.id === id) ?? STANDARD_STYLE;
        onChange({ style });
        persist(styles, style.id);
    };

    const saveStyle = (style: SignatureStyle) => {
        const list = styles.some(s => s.id === style.id)
            ? styles.map(s => (s.id === style.id ? style : s))
            : [...styles, style];
        persist(list, style.id);
        onChange({ style });
        setEditing(null);
    };

    const deleteStyle = () => {
        if (!isCustom) return;
        if (!window.confirm(`¿Eliminar el estilo «${options.style.title}»?`)) return;
        const list = styles.filter(s => s.id !== options.style.id);
        persist(list, STANDARD_STYLE.id);
        onChange({ style: STANDARD_STYLE });
    };

    const pickPfx = async () => {
        const [path] = await window.api.selectFiles({ certificate: true });
        if (!path) return;
        setPfxPath(path);
        setPassword('');
        if (options.cert?.kind === 'pfx') onChange({ cert: null, signer: null, dn: null });
    };

    const checkPfx = () => {
        if (!pfxPath) return;
        setChecking(true);
        onCheck({ kind: 'pfx', path: pfxPath, password });
    };

    const pfxOk = options.cert?.kind === 'pfx' && options.cert.path === pfxPath;
    const pfxError = source === 'pfx' && !checking && certInfo && 'error' in certInfo && certInfo.error
        ? certInfo.error : null;
    const ready = !!options.cert && (placed || options.invisible) && !busy;
    const fileName = (path: string) => path.split(/[\\/]/).pop();

    return (
        <div className="space-y-4">
            <div>
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5" /> Certificado
                </h3>

                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-2">
                    {([
                        { id: 'store', label: 'Instalado en Windows' },
                        { id: 'pfx', label: 'Archivo .pfx / .p12' },
                    ] as const).map(tab => (
                        <button
                            key={tab.id}
                            onClick={() => {
                                setSource(tab.id);
                                // Se firma con lo que se ve: cambiar de pestaña
                                // suelta el certificado de la otra.
                                if (tab.id === 'pfx' && options.cert?.kind === 'store') {
                                    onChange({ cert: null, signer: null, dn: null });
                                } else if (tab.id === 'store' && options.cert?.kind !== 'store') {
                                    const pick = store?.find(c => c.thumbprint === lastThumb.current && !c.expired)
                                        ?? store?.find(c => !c.expired);
                                    if (pick) chooseStore(pick);
                                    else onChange({ cert: null, signer: null, dn: null });
                                }
                            }}
                            className={clsx("text-[11px] font-bold py-1.5 rounded-lg transition-colors",
                                source === tab.id ? "bg-white text-indigo-700 shadow-sm" : "text-slate-500 hover:text-slate-700")}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                {source === 'store' ? (
                    <div className="space-y-1.5">
                        {loadingStore && !store && (
                            <p className="text-[11px] text-slate-400 flex items-center gap-1.5 py-2">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Buscando certificados...
                            </p>
                        )}
                        {store && store.length === 0 && (
                            <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                                No hay certificados personales instalados en Windows. Instala el
                                tuyo (FNMT, DNIe…) o usa un archivo .pfx.
                            </p>
                        )}
                        <div className="max-h-56 overflow-auto space-y-1.5 pr-0.5">
                            {store?.map(cert => {
                                const chosen = options.cert?.kind === 'store' && options.cert.thumbprint === cert.thumbprint;
                                return (
                                    <button
                                        key={cert.thumbprint}
                                        disabled={cert.expired}
                                        onClick={() => chooseStore(cert)}
                                        className={clsx(
                                            "w-full text-left rounded-xl border px-3 py-2 transition-colors",
                                            chosen ? "border-indigo-400 bg-indigo-50 ring-1 ring-indigo-300"
                                                : cert.expired ? "border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed"
                                                    : "border-slate-200 hover:border-indigo-300 hover:bg-slate-50"
                                        )}
                                        title={cert.email || cert.name}
                                    >
                                        <span className="flex items-start gap-2">
                                            <ShieldCheck className={clsx("w-4 h-4 shrink-0 mt-0.5",
                                                chosen ? "text-indigo-600" : "text-slate-400")} />
                                            <span className="min-w-0">
                                                <span className="block text-[11px] font-bold text-slate-700 leading-tight break-words">
                                                    {cert.name}
                                                </span>
                                                <span className="block text-[10px] text-slate-400 mt-0.5">
                                                    {cert.issuer} · {cert.expired
                                                        ? `caducó el ${day(cert.notAfter)}`
                                                        : `válido hasta ${day(cert.notAfter)}`}
                                                </span>
                                            </span>
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                        <button
                            onClick={loadStore}
                            disabled={loadingStore}
                            className="flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-slate-600"
                        >
                            <RefreshCw className={clsx("w-3 h-3", loadingStore && "animate-spin")} /> Volver a buscar
                        </button>
                    </div>
                ) : (
                    <div className="space-y-2">
                        <button
                            onClick={pickPfx}
                            className={clsx(
                                "w-full flex items-center gap-2 rounded-xl border-2 border-dashed px-3 py-2.5 text-left transition-colors",
                                pfxPath ? "border-indigo-300 bg-indigo-50/50" : "border-slate-300 hover:border-indigo-400"
                            )}
                        >
                            <FileKey2 className="w-4 h-4 text-indigo-500 shrink-0" />
                            <span className="text-[11px] font-semibold text-slate-600 truncate">
                                {pfxPath ? fileName(pfxPath) : 'Elegir archivo de certificado…'}
                            </span>
                        </button>
                        {pfxPath && (
                            <form
                                className="flex gap-1.5"
                                onSubmit={(e) => { e.preventDefault(); checkPfx(); }}
                            >
                                <input
                                    type="password"
                                    value={password}
                                    onChange={(e) => {
                                        setPassword(e.target.value);
                                        if (pfxOk) onChange({ cert: null, signer: null, dn: null });
                                    }}
                                    placeholder="Contraseña del certificado"
                                    autoComplete="off"
                                    className="flex-1 min-w-0 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 focus:border-indigo-400 focus:outline-none"
                                />
                                <button
                                    type="submit"
                                    disabled={busy || checking}
                                    className="text-[11px] font-bold px-3 rounded-lg bg-slate-800 text-white hover:bg-slate-700 disabled:opacity-40"
                                >
                                    {checking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Abrir'}
                                </button>
                            </form>
                        )}
                        {pfxOk && certInfo && !('error' in certInfo && certInfo.error) && (
                            <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex gap-1.5">
                                <BadgeCheck className="w-3.5 h-3.5 shrink-0 mt-px" />
                                <span>
                                    <strong>{(certInfo as CertificateInfo).name}</strong><br />
                                    {(certInfo as CertificateInfo).issuer} · válido hasta {day((certInfo as CertificateInfo).notAfter)}
                                </span>
                            </p>
                        )}
                        {pfxError && (
                            <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 flex gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> {pfxError}
                            </p>
                        )}
                    </div>
                )}
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest">Apariencia</h3>
                <label className="flex items-center gap-2 text-xs text-slate-600">
                    <input type="checkbox" className="accent-indigo-600" checked={options.invisible}
                        onChange={(e) => onChange({ invisible: e.target.checked })} />
                    <EyeOff className="w-3.5 h-3.5 text-slate-400" /> Firma invisible (sin sello en la página)
                </label>
                {!options.invisible && (
                    <div>
                        <span className="text-[11px] font-semibold text-slate-500">Estilo de firma</span>
                        <div className="mt-1 flex items-center gap-1">
                            <select
                                value={options.style.id}
                                onChange={(e) => pickStyle(e.target.value)}
                                className="flex-1 min-w-0 text-xs border border-slate-200 rounded-lg px-2 py-1.5 focus:border-indigo-400 focus:outline-none"
                            >
                                {allStyles.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
                            </select>
                            <button
                                onClick={() => setEditing(options.style)}
                                disabled={!isCustom}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                title={isCustom ? 'Editar este estilo' : 'El estándar no se edita: crea uno nuevo'}
                            >
                                <Pencil className="w-4 h-4" />
                            </button>
                            <button
                                onClick={() => setEditing({
                                    ...options.style,
                                    id: `estilo-${Date.now()}`,
                                    title: isCustom ? `${options.style.title} (copia)` : '',
                                })}
                                className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50"
                                title="Crear un estilo (con tu logo, por ejemplo)"
                            >
                                <Plus className="w-4 h-4" />
                            </button>
                            <button
                                onClick={deleteStyle}
                                disabled={!isCustom}
                                className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 disabled:opacity-30"
                                title="Eliminar este estilo"
                            >
                                <Trash2 className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                )}
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <input
                        value={options.reason}
                        onChange={(e) => onChange({ reason: e.target.value })}
                        placeholder="Motivo (opcional)"
                        className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 focus:border-indigo-400 focus:outline-none"
                    />
                    <input
                        value={options.location}
                        onChange={(e) => onChange({ location: e.target.value })}
                        placeholder="Ubicación (opcional)"
                        className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 focus:border-indigo-400 focus:outline-none"
                    />
                </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2">
                <label className="flex items-start gap-2 text-xs text-slate-600">
                    <input type="checkbox" className="accent-indigo-600 mt-0.5" checked={options.lock}
                        onChange={(e) => onChange({ lock: e.target.checked })} />
                    <span>
                        <span className="flex items-center gap-1"><Lock className="w-3.5 h-3.5 text-slate-400" /> Bloquear el documento después de firmar</span>
                        <span className="block text-[10px] text-slate-400">Nadie podrá añadir cambios ni otras firmas.</span>
                    </span>
                </label>
                <label className="flex items-start gap-2 text-xs text-slate-600">
                    <input type="checkbox" className="accent-indigo-600 mt-0.5" checked={options.timestamp}
                        onChange={(e) => onChange({ timestamp: e.target.checked })} />
                    <span>
                        <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-slate-400" /> Sello de tiempo</span>
                        <span className="block text-[10px] text-slate-400">Fecha certificada por un servidor externo (necesita Internet).</span>
                    </span>
                </label>
            </div>

            <button
                onClick={onSign}
                disabled={!ready}
                className={clsx(
                    "w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl font-bold text-white transition-all",
                    ready ? "bg-indigo-600 hover:bg-indigo-500 shadow-lg shadow-indigo-200 hover:scale-105 active:scale-95"
                        : "bg-slate-300 cursor-not-allowed"
                )}
            >
                {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <ShieldCheck className="w-5 h-5" />}
                {saveName ? 'Firmar' : 'Firmar y guardar…'}
            </button>
            {!busy && !ready && (
                <p className="text-[11px] text-slate-400 text-center -mt-2">
                    {!options.cert ? 'Elige un certificado.'
                        : 'Dibuja en la página el recuadro de la firma (o marca «invisible»).'}
                </p>
            )}
            {saveName && !signed && (
                <p className="text-[11px] text-slate-400 text-center -mt-2">
                    Se guarda junto al original como <strong>{saveName}</strong>.
                </p>
            )}

            {signed && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                        <Check className="w-4 h-4" /> Documento firmado digitalmente
                    </p>
                    <p className="text-[11px] text-emerald-700/80 mt-1">
                        {signed.signer && <>Por {signed.signer}. </>}
                        Se guardó como <strong>{fileName(signed.path)}</strong>. Si alguien
                        lo modifica, la firma dejará de ser válida.
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                        <button
                            onClick={() => window.api.openPath(signed.path)}
                            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-white border border-emerald-300 hover:bg-emerald-100 transition-colors"
                        >
                            <FileCheck2 className="w-3.5 h-3.5" /> Abrir
                        </button>
                        <button
                            onClick={() => onOpenOutput(signed.path)}
                            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-white border border-emerald-300 hover:bg-emerald-100 transition-colors"
                        >
                            <FolderOpen className="w-3.5 h-3.5" /> Ver en la carpeta
                        </button>
                    </div>
                </div>
            )}

            {editing && (
                <StyleEditor
                    initial={editing}
                    signer={options.signer ?? 'NOMBRE DEL CERTIFICADO'}
                    dn={options.dn}
                    hand={hand}
                    onCancel={() => setEditing(null)}
                    onSave={saveStyle}
                />
            )}
        </div>
    );
};
