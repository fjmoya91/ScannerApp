import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Loader2, Smartphone, X, AlertTriangle, Wifi, Copy, Check } from 'lucide-react';
import { PhoneLink } from '../types';

interface PhoneSignModalProps {
    onClose: () => void;
}

/**
 * El enlace para firmar desde el móvil.
 *
 * El QR no es un adorno: la alternativa es teclear `http://192.168.1.37:52341/f/`
 * más treinta y dos caracteres en un teclado de móvil, con un error de tecleo
 * garantizado. La URL se enseña igualmente porque hay teléfonos sin lector de QR
 * decente y porque a veces hace falta mandarla por otro medio.
 */
export const PhoneSignModal: React.FC<PhoneSignModalProps> = ({ onClose }) => {
    const [enlace, setEnlace] = useState<PhoneLink | null>(null);
    const [qr, setQr] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [restante, setRestante] = useState(0);
    const [copiado, setCopiado] = useState(false);
    const [otras, setOtras] = useState(false);
    const vivo = useRef(true);

    useEffect(() => {
        vivo.current = true;
        window.api.phoneSignStart()
            .then(async (link) => {
                if (!vivo.current) return;
                setEnlace(link);
                setQr(await QRCode.toDataURL(link.url, { margin: 1, width: 460 }));
            })
            .catch((err) => vivo.current && setError(err?.message ?? 'No se pudo abrir el enlace.'));

        return () => {
            vivo.current = false;
            // Cerrar la ventana APAGA el servidor: nada escuchando en la red
            // más tiempo del que dura la firma.
            window.api.phoneSignStop();
        };
    }, []);

    // Cuenta atrás. El enlace caduca solo; esto es para que no sorprenda.
    useEffect(() => {
        if (!enlace) return;
        const tick = () => setRestante(Math.max(0, enlace.caducaEn - Date.now()));
        tick();
        const id = setInterval(tick, 1000);
        return () => clearInterval(id);
    }, [enlace]);

    const minutos = Math.floor(restante / 60000);
    const segundos = Math.floor((restante % 60000) / 1000);
    const caducado = !!enlace && restante <= 0;

    const copiar = async () => {
        if (!enlace) return;
        await navigator.clipboard.writeText(enlace.url);
        setCopiado(true);
        setTimeout(() => setCopiado(false), 2000);
    };

    return (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-6">
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden">
                <header className="px-6 py-4 flex items-center gap-3 border-b border-slate-100">
                    <Smartphone className="w-5 h-5 text-indigo-600" />
                    <div className="flex-1 min-w-0">
                        <h2 className="font-bold text-slate-800">Firmar desde el móvil</h2>
                        <p className="text-[11px] text-slate-400">
                            El documento no sale de este ordenador: solo vuelve la firma.
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </header>

                <div className="p-6">
                    {error ? (
                        <div className="flex gap-3 bg-red-50 border border-red-200 text-red-800 rounded-2xl px-4 py-3">
                            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                            <p className="text-xs">{error}</p>
                        </div>
                    ) : !enlace || !qr ? (
                        <div className="h-64 flex flex-col items-center justify-center gap-3 text-slate-400">
                            <Loader2 className="w-8 h-8 animate-spin" />
                            <p className="text-xs">Abriendo el enlace…</p>
                        </div>
                    ) : caducado ? (
                        <div className="h-64 flex flex-col items-center justify-center gap-3 text-center">
                            <p className="text-sm font-bold text-slate-700">El enlace ha caducado</p>
                            <p className="text-xs text-slate-500 max-w-xs">
                                Cierra y vuelve a abrir «Firmar desde el móvil» para generar otro.
                            </p>
                        </div>
                    ) : (
                        <>
                            <div className="flex justify-center mb-4">
                                <img src={qr} alt="Código QR" className="w-56 h-56 rounded-xl" />
                            </div>
                            <ol className="text-xs text-slate-600 space-y-1.5 mb-4">
                                <li><strong>1.</strong> Con el teléfono en la <strong>misma Wi-Fi</strong> que este ordenador.</li>
                                <li><strong>2.</strong> Apunta con la cámara al código.</li>
                                <li><strong>3.</strong> Firma con el dedo o el lápiz y pulsa «Enviar firma».</li>
                            </ol>

                            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                                <code className="text-[11px] text-slate-600 truncate flex-1">{enlace.url}</code>
                                <button
                                    onClick={copiar}
                                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 shrink-0"
                                    title="Copiar el enlace"
                                >
                                    {copiado ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                                </button>
                            </div>

                            <div className="flex items-center justify-between mt-3 text-[11px]">
                                <span className="text-slate-400">
                                    Caduca en {minutos}:{String(segundos).padStart(2, '0')} · un solo uso
                                </span>
                                {enlace.alternativas.length > 0 && (
                                    <button
                                        onClick={() => setOtras(!otras)}
                                        className="text-indigo-600 font-semibold hover:underline"
                                    >
                                        ¿No conecta?
                                    </button>
                                )}
                            </div>

                            {/* Un portátil normal tiene varias direcciones —Wi-Fi,
                                cable, VPN, máquinas virtuales— y solo una es la
                                que ve el teléfono. Se elige la más probable, pero
                                acertar siempre es imposible. */}
                            {otras && (
                                <div className="mt-3 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5">
                                    <p className="text-[11px] text-amber-900 mb-2 flex gap-1.5">
                                        <Wifi className="w-3.5 h-3.5 shrink-0 mt-px" />
                                        <span>
                                            La primera vez, Windows pregunta si permitir la app en la red:
                                            hay que decir que sí. Si el móvil no abre la página, prueba con
                                            otra dirección de este equipo:
                                        </span>
                                    </p>
                                    {enlace.alternativas.map((alt) => (
                                        <button
                                            key={alt}
                                            onClick={async () => setQr(await QRCode.toDataURL(alt, { margin: 1, width: 460 }))}
                                            className="block w-full text-left text-[11px] font-mono text-amber-800 hover:bg-amber-100 rounded px-2 py-1 truncate"
                                        >
                                            {alt}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};
