import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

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
            <App />
        </React.StrictMode>,
    )
} catch (e) {
    const errDiv = document.createElement('div');
    errDiv.innerText = "Calculated Error: " + String(e);
    document.body.appendChild(errDiv);
}
