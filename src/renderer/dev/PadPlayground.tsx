import React, { useState } from 'react';
import { PenTool } from 'lucide-react';
import { SignaturePad } from '../components/SignaturePad';
import { SignTool } from '../components/SignTool';
import { ExtractedInk } from '../lib/ink';
import { CertificateInfo, DocPage } from '../types';

/**
 * Banco de pruebas de la firma a mano, sólo en desarrollo (`?pad` en la URL).
 *
 * Existe porque lo que hay que juzgar aquí — si el trazo pasa por bolígrafo —
 * no se puede juzgar sobre la hoja blanca donde se dibuja: hace falta verlo ya
 * recortado, con su transparencia, encima de un documento y a tamaño de
 * estampado. Nada de esto necesita el motor de Python, así que se prueba en el
 * navegador con `npx vite --mode browser`.
 */

// Una página en blanco con dos líneas, para colocar la firma encima.
const FAKE_PAGE = 'data:image/svg+xml;utf8,' + encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="595" height="842">
  <rect width="595" height="842" fill="#fff"/>
  <text x="70" y="120" font-family="Arial" font-size="15" font-weight="bold">ACTA DE RECEPCIÓN Y FIN DE OBRA</text>
  <text x="70" y="640" font-family="Arial" font-size="11" fill="#333">El titular de la instalación</text>
  <line x1="70" y1="700" x2="300" y2="700" stroke="#999"/>
  <text x="70" y="716" font-family="Arial" font-size="9" fill="#666">Fdo.</text>
</svg>`);

// Veinte páginas, para probar a ir a una escribiendo su número.
const FAKE_PAGES: DocPage[] = Array.from({ length: 20 }, (_, index) =>
    ({ index, width: 595, height: 842, rotation: 0, thumb: FAKE_PAGE }));

/**
 * El motor no existe en el navegador. Se simula lo justo para poder recorrer la
 * herramienta entera: elegir imagen no hace nada y estampar sólo se anota.
 */
if (!window.api) {
    (window as any).api = {
        // Elegir certificado devuelve uno de mentira; imágenes, nada.
        selectFiles: async (o?: { certificate?: boolean }) => (o?.certificate ? ['C:/certs/mi_certificado.p12'] : []),
        confirmDiscard: async () => true,
        // Los estilos de firma, en memoria del navegador en vez de en un fichero.
        loadSignatureStyles: async () => {
            try { return JSON.parse(localStorage.getItem('pad.styles') ?? '') } catch { return { styles: [], current: null }; }
        },
        saveSignatureStyles: async (data: unknown) => { localStorage.setItem('pad.styles', JSON.stringify(data)); return true; },
        // Sin Electron no hay almacén de certificados: dos de mentira, uno caducado.
        listCertificates: async () => [
            { thumbprint: 'AAA', name: 'GARCÍA LÓPEZ MARÍA - 12345678Z', issuer: 'AC FNMT Usuarios', notBefore: '2025-01-01', notAfter: '2029-03-01', expired: false },
            { thumbprint: 'BBB', name: 'EMPRESA EJEMPLO SL (R: B12345678)', issuer: 'AC Representación', notBefore: '2023-01-01', notAfter: '2025-03-01', expired: true },
        ],
        // El servidor de firma por móvil sólo existe dentro de Electron.
        onPhoneSignature: () => { },
        offPhoneSignature: () => { },
        phoneSignStart: async () => { throw new Error('Sólo en la app de escritorio.'); },
        phoneSignStop: async () => true,
        // Devuelve el propio data URL en vez de una ruta inventada: el motor
        // de verdad acepta la firma incrustada, y así lo que llega al
        // «estampado» es una imagen que se puede pintar de verdad.
        saveTempImage: async (dataUrl: string) => dataUrl,
        doc: (spec: any) => console.log('[simulado] doc', spec),
        edit: (spec: any) => console.log('[simulado] edit', spec),
    };
}

interface Stamp {
    page: number; image: string; x: number; y: number; width: number;
    rotation: number; ink: boolean;
}

const PadPlayground: React.FC = () => {
    const [open, setOpen] = useState(false);
    const [ink, setInk] = useState<ExtractedInk | null>(null);
    // El motor no existe aquí, así que el banco hace su papel: acusa el
    // estampado y ACUMULA las firmas sobre una página. Sin pintarlas, estampar
    // parecía no hacer nada y se leía como un fallo.
    const [stamps, setStamps] = useState<Stamp[]>([]);
    const [fakePage, setFakePage] = useState(0);
    const [certInfo, setCertInfo] = useState<CertificateInfo | { error: string } | null>(null);
    const [signed, setSigned] = useState<{ path: string; signer?: string } | null>(null);

    return (
        <div className="min-h-screen bg-slate-100 p-8">
            <div className="max-w-6xl mx-auto">
                <h1 className="text-2xl font-bold text-slate-800 mb-1">Firma a mano — banco de pruebas</h1>
                <p className="text-sm text-slate-500 mb-6">
                    Sólo en desarrollo. Dibuja y comprueba cómo queda la tinta sobre el papel.
                </p>

                <button
                    onClick={() => setOpen(true)}
                    className="flex items-center gap-2 px-5 py-3 rounded-2xl font-bold text-white bg-indigo-600 hover:bg-indigo-500 shadow-lg shadow-indigo-200"
                >
                    <PenTool className="w-5 h-5" /> Dibujar firma
                </button>

                {ink && (
                    <div className="mt-8 grid md:grid-cols-2 gap-6">
                        <div>
                            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">
                                A tamaño de estampado (28 % de un A4)
                            </h2>
                            <div className="bg-white shadow-xl relative p-10" style={{ width: 397, height: 561 }}>
                                <div className="absolute left-10 right-10 bottom-24 border-b border-slate-300" />
                                <p className="absolute left-10 bottom-16 text-[9px] text-slate-500">Fdo.: el titular</p>
                                <img
                                    src={ink.dataUrl}
                                    alt=""
                                    className="absolute left-10 bottom-[6.5rem] mix-blend-multiply"
                                    style={{ width: 111 }}
                                />
                            </div>
                        </div>
                        <div>
                            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">
                                Tinta recortada ({ink.width} × {ink.height} px)
                            </h2>
                            <div
                                className="rounded-2xl border border-slate-200 p-4"
                                style={{
                                    background:
                                        'repeating-conic-gradient(#f1f5f9 0 25%, #fff 0 50%) 50%/16px 16px',
                                }}
                            >
                                <img src={ink.dataUrl} alt="" className="w-full" />
                            </div>
                        </div>
                    </div>
                )}

                <div className="mt-10 pt-8 border-t border-slate-200">
                    <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">
                        Herramienta «Firmar» completa (motor simulado)
                    </h2>
                    <div className="bg-white rounded-3xl p-6">
                        <SignTool
                            pages={FAKE_PAGES}
                            pageIndex={fakePage}
                            preview={FAKE_PAGE}
                            loading={false}
                            busy={false}
                            onPageChange={setFakePage}
                            stamped={stamps.length}
                            lastOutput={null}
                            onStamp={(s) => setStamps((all) => [...all, s as Stamp])}
                            onDni={() => { }}
                            onScan={() => console.log('[simulado] descargar escaneado')}
                            onOpenOutput={() => { }}
                            certInfo={certInfo}
                            onCheckCertificate={(cert) => {
                                setCertInfo(null);
                                // Contraseña «prueba» = bien; cualquier otra, la del motor
                                window.setTimeout(() => setCertInfo(cert.kind === 'pfx' && cert.password !== 'prueba'
                                    ? { error: 'La contraseña del certificado no es correcta.' }
                                    : {
                                        name: 'PRUEBA FIRMA ÑÚÑEZ - 00000000T', issuer: 'AC PRUEBAS',
                                        notBefore: '2026-01-01T00:00:00', notAfter: '2028-01-01T00:00:00', expired: false,
                                    }), 300);
                            }}
                            onDigitalSign={(spec) => {
                                console.log('[simulado] digital-sign', JSON.stringify(spec));
                                (window as any).__lastDigital = spec;
                                window.setTimeout(() => setSigned({ path: 'C:/Users/x/contrato_firmado.pdf', signer: 'PRUEBA' }), 300);
                            }}
                            signedOutput={signed}
                        />
                    </div>
                    {stamps.length > 0 && (
                        <div className="mt-6 grid md:grid-cols-[300px_1fr] gap-6">
                            <div>
                                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">
                                    Documento resultante ({stamps.length} firma{stamps.length === 1 ? '' : 's'})
                                </h3>
                                <div className="relative bg-white shadow-xl" style={{ aspectRatio: '595 / 842' }}>
                                    <img src={FAKE_PAGE} alt="" className="absolute inset-0 w-full h-full" />
                                    {stamps.map((s, i) => (
                                        <img
                                            key={i}
                                            src={s.image}
                                            alt=""
                                            className="absolute mix-blend-multiply"
                                            style={{
                                                left: `${s.x * 100}%`,
                                                top: `${s.y * 100}%`,
                                                width: `${s.width * 100}%`,
                                                transform: `translate(-50%, -50%) rotate(${s.rotation}deg)`,
                                            }}
                                        />
                                    ))}
                                </div>
                                <button
                                    onClick={() => setStamps([])}
                                    className="mt-2 w-full px-3 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-200"
                                >
                                    Vaciar el documento
                                </button>
                            </div>
                            <div>
                                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">
                                    Lo que recibiría el motor
                                </h3>
                                <pre className="text-[11px] bg-white border border-slate-200 text-slate-600 rounded-2xl p-4 overflow-auto max-h-64">
                                    {JSON.stringify(
                                        stamps.map((s) => ({
                                            ...s,
                                            // El data URL de la firma son cientos de KB:
                                            // lo que hay que poder leer es todo lo demás.
                                            image: `${s.image.slice(0, 28)}… (${Math.round(s.image.length / 1024)} KB)`,
                                        })),
                                        null, 2)}
                                </pre>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {open && (
                <SignaturePad
                    onCancel={() => setOpen(false)}
                    onAccept={(result) => { setInk(result); setOpen(false); }}
                />
            )}
        </div>
    );
};

export default PadPlayground;
