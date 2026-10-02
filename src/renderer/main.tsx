import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

// Banco de pruebas de la firma a mano: `?pad` en el navegador, sin Electron ni
// motor detrás. Va en un chunk aparte, así que no entra en la app empaquetada.
const showPad = import.meta.env.DEV && new URLSearchParams(location.search).has('pad')
const PadPlayground = React.lazy(() => import('./dev/PadPlayground'))

// Lo mismo para el editor de texto: `?edit` monta la herramienta con una página
// de mentira, para probar el cursor y el reflujo sin abrir un PDF.
const showEdit = import.meta.env.DEV && new URLSearchParams(location.search).has('edit')
const EditPlayground = React.lazy(() => import('./dev/EditPlayground'))

// Y para «Borrar»: `?erase` monta la herramienta con una página que parece
// escaneada y un motor simulado que tarda como el de verdad.
const showErase = import.meta.env.DEV && new URLSearchParams(location.search).has('erase')
const ErasePlayground = React.lazy(() => import('./dev/ErasePlayground'))

// Firmar desde el móvil: el PC sirve ESTA misma interfaz en `/f/<token>`, y por
// esa ruta se monta solo la hoja de firma. No hay `window.api` al otro lado —
// es un navegador normal—, así que no puede montarse la app entera.
const enMovil = /^\/f\/[a-f0-9]{32}$/.test(location.pathname)
const PhoneSign = React.lazy(() => import('./views/PhoneSign'))

// Un fichero soltado FUERA de una zona de suelta hace que la ventana NAVEGUE a
// él: la app desaparece y queda un PDF a pantalla completa. Va aquí y no dentro
// de un componente porque es una propiedad de la ventana, y tiene que valer se
// monte lo que se monte. Sin captura, así que las zonas de suelta lo reciben
// primero y siguen funcionando.
const swallowDrop = (event: DragEvent) => event.preventDefault()
window.addEventListener('dragover', swallowDrop)
window.addEventListener('drop', swallowDrop)

// Global error handler
window.onerror = function (message, source, lineno, colno) {
    const errDiv = document.createElement('div');
    errDiv.style.color = 'red';
    errDiv.style.padding = '20px';
    errDiv.style.fontFamily = 'monospace';
    errDiv.innerText = `Runtime Error:\n${message}\nat ${source}:${lineno}:${colno}`;
    document.body.appendChild(errDiv);
};

try {
    ReactDOM.createRoot(document.getElementById('root')!).render(
        <React.StrictMode>
            {enMovil
                ? <Suspense fallback={null}><PhoneSign /></Suspense>
                : showPad
                    ? <Suspense fallback={null}><PadPlayground /></Suspense>
                    : showEdit
                        ? <Suspense fallback={null}><EditPlayground /></Suspense>
                        : showErase
                            ? <Suspense fallback={null}><ErasePlayground /></Suspense>
                            : <App />}
        </React.StrictMode>,
    )
} catch (e) {
    const errDiv = document.createElement('div');
    errDiv.innerText = "Calculated Error: " + String(e);
    document.body.appendChild(errDiv);
}
