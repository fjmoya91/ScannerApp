import React from 'react';
import { FileItem } from '../types';
import { FileText, Image as ImageIcon, CheckCircle, XCircle, Loader2, Trash2 } from 'lucide-react';
import clsx from 'clsx';

interface FileRowProps {
    item: FileItem;
    onRemove: (id: string) => void;
}

export const FileRow: React.FC<FileRowProps> = ({ item, onRemove }) => {
    const getIcon = () => {
        if (item.name.endsWith('.pdf')) return <FileText className="text-red-500" />;
        if (item.name.endsWith('.docx')) return <FileText className="text-blue-500" />;
        return <ImageIcon className="text-green-500" />;
    };

    const isProcessing = item.status === 'processing';

    return (
        <div className={clsx(
            "flex items-center p-4 bg-white rounded-xl shadow-sm mb-3 border transition-all hover:shadow-md",
            item.status === 'error' ? "border-red-100 bg-red-50/10" : "border-slate-100"
        )}>
            <div className="mr-4 p-2 bg-slate-50 rounded-lg">
                {getIcon()}
            </div>

            <div className="flex-1 min-w-0 mr-4">
                <div className="flex justify-between mb-2">
                    <span className="font-semibold text-slate-700 truncate text-sm" title={item.name}>{item.name}</span>
                    <span className={clsx(
                        "text-xs font-bold uppercase tracking-wider",
                        item.status === 'completed' && "text-green-500",
                        item.status === 'error' && "text-red-500",
                        item.status === 'pending' && "text-slate-400",
                        item.status === 'processing' && "text-blue-500"
                    )}>{item.status}</span>
                </div>

                {/* Progress Bar */}
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                        className={clsx(
                            "h-full transition-all duration-500 ease-out rounded-full",
                            item.status === 'error' ? "bg-red-400" : "bg-blue-500",
                            item.status === 'completed' ? "bg-green-500" : ""
                        )}
                        style={{ width: `${item.progress}%` }}
                    />
                </div>

                {item.status === 'error' && (
                    <p className="text-xs text-red-500 mt-2 font-mono bg-red-50 p-1 rounded px-2">{item.message}</p>
                )}
            </div>

            <div className="ml-2 flex items-center gap-3">
                {item.status === 'completed' && <CheckCircle className="w-6 h-6 text-green-500" />}
                {item.status === 'error' && <XCircle className="w-6 h-6 text-red-500" />}
                {item.status === 'processing' && <Loader2 className="w-6 h-6 text-blue-500 animate-spin" />}

                {!isProcessing && (
                    <button
                        onClick={() => onRemove(item.id)}
                        className="p-2 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-full transition-colors"
                        title="Eliminar"
                    >
                        <Trash2 className="w-5 h-5" />
                    </button>
                )}
            </div>
        </div>
    );
};
