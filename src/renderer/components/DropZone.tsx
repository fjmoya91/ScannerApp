import React, { useCallback, useRef, useState } from 'react';
import { Upload, FolderPlus } from 'lucide-react';
import clsx from 'clsx';

interface DropZoneProps {
    onFilesDropped: (files: File[]) => void;
}

export const DropZone: React.FC<DropZoneProps> = ({ onFilesDropped }) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const [isDragActive, setIsDragActive] = useState(false);

    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragActive(false);

        const files = Array.from(e.dataTransfer.files).filter(f =>
            f.name.endsWith('.pdf') ||
            f.name.endsWith('.docx') ||
            f.name.match(/\.(jpg|jpeg|png)$/i)
        );

        if (files.length > 0) {
            onFilesDropped(files);
        }
    }, [onFilesDropped]);

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragActive(true);
    };

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragActive(false);
    };

    const handleClick = () => {
        inputRef.current?.click();
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files.length > 0) {
            const files = Array.from(e.target.files);
            onFilesDropped(files);
            // Reset input so same files can be selected again if needed
            e.target.value = '';
        }
    };

    return (
        <div
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onClick={handleClick}
            className={clsx(
                "border-2 border-dashed rounded-2xl",
                "h-72 flex flex-col items-center justify-center",
                "transition-all duration-300 cursor-pointer group",
                isDragActive
                    ? "border-blue-500 bg-blue-50 scale-[1.02]"
                    : "border-slate-300 bg-slate-50 hover:bg-white hover:border-blue-400 hover:shadow-lg"
            )}
        >
            <input
                type="file"
                multiple
                accept=".pdf,.docx,.jpg,.jpeg,.png"
                className="hidden"
                ref={inputRef}
                onChange={handleInputChange}
            />

            <div className={clsx(
                "p-4 rounded-full mb-4 transition-colors duration-300",
                isDragActive ? "bg-blue-100 text-blue-600" : "bg-white text-slate-400 group-hover:bg-blue-50 group-hover:text-blue-500"
            )}>
                {isDragActive ? <FolderPlus className="w-12 h-12" /> : <Upload className="w-12 h-12" />}
            </div>

            <p className={clsx(
                "text-xl font-semibold transition-colors duration-300",
                isDragActive ? "text-blue-600" : "text-slate-600 group-hover:text-slate-800"
            )}>
                {isDragActive ? "¡Suelta los archivos!" : "Arrastra tus archivos aquí"}
            </p>

            <p className="text-sm text-slate-400 mt-2 group-hover:text-slate-500">
                o haz clic para buscar en carpeta
            </p>

            <div className="mt-4 flex gap-2 text-xs text-slate-300 font-mono">
                <span className="px-2 py-1 bg-white rounded border border-slate-200">PDF</span>
                <span className="px-2 py-1 bg-white rounded border border-slate-200">DOCX</span>
                <span className="px-2 py-1 bg-white rounded border border-slate-200">IMG</span>
            </div>
        </div>
    );
};
