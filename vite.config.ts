import { defineConfig } from 'vite'
import path from 'node:path'
import electron from 'vite-plugin-electron/simple'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
//
// `vite --mode browser` sirve el renderer SIN levantar Electron, para poder
// probar en el navegador lo que no depende del motor (la firma a mano, por
// ejemplo) antes de tocar la app de escritorio.
export default defineConfig(({ mode }) => ({
    base: './',
    build: {
        outDir: 'build/renderer',
        emptyOutDir: true,
    },
    plugins: [
        react(),
        ...(mode === 'browser' ? [] : [electron({
            main: {
                // Shortcut of `build.lib.entry`.
                entry: 'src/main/main.ts',
            },
            preload: {
                // Shortcut of `build.rollupOptions.input`.
                // Preload scripts may contain Web assets, so use the `build.rollupOptions.input` instead `build.lib.entry`.
                input: path.join(__dirname, 'src/main/preload.ts'),
            },
            // Ployfill the Electron and Node.js built-in modules for Renderer process.
            // See 👉 https://github.com/electron-vite/vite-plugin-electron-renderer
            renderer: {},
        })]),
    ],
}))
