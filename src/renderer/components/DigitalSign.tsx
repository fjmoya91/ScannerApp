import React, { useEffect, useRef, useState } from 'react';
import {
    ShieldCheck, KeyRound, FileKey2, RefreshCw, Loader2, Lock, Clock, Check,
    AlertTriangle, FolderOpen, EyeOff, BadgeCheck,
} from 'lucide-react';
import clsx from 'clsx';
import { Box, CertificateChoice, CertificateInfo, StoreCertificate } from '../types';

/**
 * Firmar con certificado, como «Firmar con certificado» de Acrobat.
 *
 * No es la firma manuscrita: aquí no se estampa un dibujo, se SELLA el PDF con
 * un certificado (el de la FNMT, el de representación, un DNIe o un .pfx). El
 * resultado es un fichero nuevo; cualquier cambio posterior en él se nota al
 * abrirlo, y por eso se guarda aparte y el documento de trabajo sigue editable.
 */

export interface DigitalOptions {
    cert: CertificateChoice | null;
    /** El nombre que saldrá en el sello, para enseñarlo ya en la página. */
    signer: string | null;
    reason: string;
    location: string;
    showName: boolean;
    showDetails: boolean;
    /** Poner la firma manuscrita (la de la otra pestaña) en lugar del nombre. */
    useImage: boolean;
    invisible: boolean;
    lock: boolean;
    timestamp: boolean;
}

export const DEFAULT_DIGITAL: DigitalOptions = {
    cert: null, signer: null, reason: '', location: '',
    showName: true, showDetails: true, useImage: false,
    invisible: false, lock: false, timestamp: false,
};

/** Lo que se recuerda entre sesiones. Nunca la contraseña. */
const MEMORY = 'scannerapp.digital';

export function rememberedDigital(): Partial<DigitalOptions> & { thumbprint?: string } {
    try {
        return JSON.parse(localStorage.getItem(MEMORY) ?? '{}');
    } catch {
        return {};
    }
}

function remember(options: DigitalOptions) {
    try {
        localStorage.setItem(MEMORY, JSON.stringify({
            reason: options.reason, location: options.location,
            showName: options.showName, showDetails: options.showDetails,
            lock: options.lock, timestamp: options.timestamp,
            thumbprint: options.cert?.kind === 'store' ? options.cert.thumbprint : undefined,
        }));
    } catch { /* sin memoria, no pasa nada */ }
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

// ---------------------------------------------------------------------------
// El recuadro sobre la página

interface CertBoxProps {
    value: Box | null;
    onChange: (box: Box | null) => void;
    /** Ancho / alto de la página, para que el recuadro por defecto salga apaisado. */
    pageAspect: number;
    options: DigitalOptions;
    image: string | null;
}

/**
 * «Arrastre para crear el área de firma»: se dibuja un recuadro sobre la
 * página, o un clic lo pone de un tamaño razonable. Después se mueve
 * arrastrándolo y se cambia de tamaño por la esquina.
 */
export const CertBoxLayer: React.FC<CertBoxProps> = ({ value, onChange, pageAspect, options, image }) => {
    const layer = useRef<HTMLDivElement>(null);
    const gesture = useRef<{
        kind: 'draw' | 'move' | 'resize'; x: number; y: number; origin: Box | null; moved: boolean;
    } | null>(null);
    const [now, setNow] = useState(acrobatDate());

    useEffect(() => {
        const timer = window.setInterval(() => setNow(acrobatDate()), 1000);
        return () => window.clearInterval(timer);
    }, []);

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

    const name = options.signer ?? 'Nombre del certificado';
    const left = options.useImage && image ? 'image' : options.showName ? 'name' : null;
    const details = options.showDetails || !left;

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
                    {/* Lo que va a salir, aproximado: el sello lo dibuja el motor */}
                    <div className="absolute inset-0 flex gap-[3%] p-[3%] pointer-events-none text-slate-900 overflow-hidden"
                        style={{ fontFamily: 'Arial, sans-serif' }}>
                        {left === 'image' && (
                            <div className="flex-1 flex items-center justify-center min-w-0">
                                <img src={image!} alt="" className="max-w-full max-h-full object-contain" />
                            </div>
                        )}
                        {left === 'name' && (
                            <div className="flex-1 flex items-center min-w-0 leading-[1.1] break-words"
                                style={{ fontSize: 'min(24cqh, 6.5cqw)' }}>
                                {name}
                            </div>
                        )}
                        {details && (
                            <div className="flex-1 flex flex-col justify-center min-w-0 leading-[1.18] break-words"
                                style={{ fontSize: 'min(12cqh, 3.4cqw)' }}>
                                <span>Firmado digitalmente por</span>
                                <span>{name}</span>
                                <span>Fecha: {now}</span>
                                {options.reason.trim() && <span>Motivo: {options.reason.trim()}</span>}
                                {options.location.trim() && <span>Ubicación: {options.location.trim()}</span>}
                            </div>
                        )}
                    </div>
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
// El panel

interface PanelProps {
    busy: boolean;
    options: DigitalOptions;
    onChange: (change: Partial<DigitalOptions>) => void;
    placed: boolean;
    /** Hay una firma manuscrita cargada en la otra pestaña. */
    hasImage: boolean;
    /** Lo último que dijo el motor de un .pfx: quién es, o por qué no vale. */
    certInfo: (CertificateInfo & { error?: undefined }) | { error: string } | null;
    onCheck: (cert: CertificateChoice) => void;
    onSign: () => void;
    signed: { path: string; signer?: string } | null;
    onOpenOutput: (path: string) => void;
}

export const DigitalSignPanel: React.FC<PanelProps> = ({
    busy, options, onChange, placed, hasImage, certInfo, onCheck, onSign, signed, onOpenOutput,
}) => {
    const [store, setStore] = useState<StoreCertificate[] | null>(null);
    const [loadingStore, setLoadingStore] = useState(false);
    const [source, setSource] = useState<'store' | 'pfx'>('store');
    const [pfxPath, setPfxPath] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    const [checking, setChecking] = useState(false);

    const loadStore = async () => {
        setLoadingStore(true);
        try {
            const list = await window.api.listCertificates();
            setStore(list);
            // El que se usó la última vez, si sigue ahí; si no, el primero vigente.
            if (!options.cert || options.cert.kind === 'store') {
                const last = rememberedDigital().thumbprint;
                const pick = list.find(c => c.thumbprint === (options.cert as any)?.thumbprint)
                    ?? list.find(c => c.thumbprint === last && !c.expired)
                    ?? list.find(c => !c.expired);
                if (pick) onChange({ cert: { kind: 'store', thumbprint: pick.thumbprint }, signer: pick.name });
            }
        } catch {
            setStore([]);
        } finally {
            setLoadingStore(false);
        }
    };

    useEffect(() => {
        loadStore();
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
            onChange({ cert: { kind: 'pfx', path: pfxPath, password }, signer: info.name });
        }
        // Sólo cuando llega la respuesta.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [certInfo]);

    const pickPfx = async () => {
        const [path] = await window.api.selectFiles({ certificate: true });
        if (!path) return;
        setPfxPath(path);
        setPassword('');
        if (options.cert?.kind === 'pfx') onChange({ cert: null, signer: null });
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
                                    onChange({ cert: null, signer: null });
                                } else if (tab.id === 'store' && options.cert?.kind !== 'store') {
                                    const pick = store?.find(c => c.thumbprint === rememberedDigital().thumbprint && !c.expired)
                                        ?? store?.find(c => !c.expired);
                                    onChange(pick
                                        ? { cert: { kind: 'store', thumbprint: pick.thumbprint }, signer: pick.name }
                                        : { cert: null, signer: null });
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
                                        onClick={() => onChange({ cert: { kind: 'store', thumbprint: cert.thumbprint }, signer: cert.name })}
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
                                        if (pfxOk) onChange({ cert: null, signer: null });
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
                    <>
                        <label className="flex items-center gap-2 text-xs text-slate-600">
                            <input type="checkbox" className="accent-indigo-600" checked={options.showName}
                                onChange={(e) => onChange({ showName: e.target.checked })} />
                            Nombre en grande
                        </label>
                        <label className="flex items-center gap-2 text-xs text-slate-600">
                            <input type="checkbox" className="accent-indigo-600" checked={options.showDetails}
                                onChange={(e) => onChange({ showDetails: e.target.checked })} />
                            «Firmado digitalmente por…» y la fecha
                        </label>
                        <label className={clsx("flex items-center gap-2 text-xs",
                            hasImage ? "text-slate-600" : "text-slate-300")}
                            title={hasImage ? '' : 'Carga o dibuja antes tu firma en «A mano»'}>
                            <input type="checkbox" className="accent-indigo-600" disabled={!hasImage}
                                checked={options.useImage && hasImage}
                                onChange={(e) => onChange({ useImage: e.target.checked })} />
                            Con mi firma manuscrita en lugar del nombre
                        </label>
                    </>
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
                Firmar y guardar…
            </button>
            {!busy && !ready && (
                <p className="text-[11px] text-slate-400 text-center -mt-2">
                    {!options.cert ? 'Elige un certificado.'
                        : 'Dibuja en la página el recuadro de la firma (o marca «invisible»).'}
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
                    <button
                        onClick={() => onOpenOutput(signed.path)}
                        className="mt-2 w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-white border border-emerald-300 hover:bg-emerald-100 transition-colors"
                    >
                        <FolderOpen className="w-3.5 h-3.5" /> Ver en la carpeta
                    </button>
                </div>
            )}
        </div>
    );
};
