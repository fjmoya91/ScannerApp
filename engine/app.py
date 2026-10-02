import sys
import os
import argparse
from utils import emit_error

def main():
    parser = argparse.ArgumentParser(description="Scanner App Engine")
    parser.add_argument("input_file", help="Path to input file")
    parser.add_argument("output_folder", help="Path to output folder")
    parser.add_argument("--poppler", help="Path to poppler bin", default=None)
    parser.add_argument("--signature", help="Path to signature image for Anexo mode", default=None)
    parser.add_argument("--dni-front", help="Path to DNI front image", default=None)
    parser.add_argument("--dni-back", help="Path to DNI back image", default=None)
    parser.add_argument("--command", help="Command: sign, process, preview", default=None)
    parser.add_argument("--x", type=float, help="Relative X position for signature", default=None)
    parser.add_argument("--y", type=float, help="Relative Y position for signature", default=None)
    parser.add_argument("--page-index", type=int, help="Page index (0-based) for signature placement", default=None)
    parser.add_argument("--attachment", help="Path to an extra PDF attachment to append", default=None)
    parser.add_argument("--files", nargs='+', help="List of files to process or merge", default=None)
    parser.add_argument("--output-file", help="Full output file path (overrides auto-generated name)", default=None)
    parser.add_argument("--extra-files", nargs='+', help="Additional image/pdf pages to append to the main document", default=None)
    parser.add_argument("--sig-width", type=float, help="Signature width relative to page width (0-1)", default=None)
    parser.add_argument("--sig-rotation", type=float, help="Signature rotation in clockwise degrees", default=None)
    parser.add_argument("--dpi", type=int, help="Resolution for PDF to image export", default=200)
    parser.add_argument("--format", help="Image format for export: jpg or png", default="jpg")
    parser.add_argument("--spec-file", help="JSON file describing the pages to assemble", default=None)
    parser.add_argument("--preview-width", type=int, help="Max width in px for preview thumbnails", default=1200)

    args = parser.parse_args()
    
    # Import here to catch dependency errors
    from converter import ScannerEngine, SignerEngine
    
    # Validation
    if not os.path.exists(args.input_file):
        emit_error(f"File not found: {args.input_file}")
        sys.exit(1)
        
    if not os.path.exists(args.output_folder):
        emit_error(f"Folder not found: {args.output_folder}")
        sys.exit(1)

    # Determine Poppler path
    # 1. Argument
    # 2. Local vendor folder (for portable builds)
    # 3. None (System PATH)
    poppler = args.poppler
    if not poppler:
        if getattr(sys, 'frozen', False):
             base_path = sys._MEIPASS
        else:
             base_path = os.path.dirname(os.path.abspath(__file__))
        
        vendor_base = os.path.join(base_path, "vendor", "poppler")
        if os.path.exists(vendor_base):
            # Search for 'bin' directory recursively in vendor/poppler
            for root, dirs, files in os.walk(vendor_base):
                if "bin" in dirs:
                    possible_bin = os.path.join(root, "bin")
                    # Verify it has pdftoppm or similar
                    if any(f.startswith("pdftoppm") for f in os.listdir(possible_bin)):
                        poppler = possible_bin
                        break
    
    if args.command == "preview":
        engine = ScannerEngine(poppler_path=poppler)
        engine.get_previews(args.input_file, max_width=args.preview_width)
    elif args.command == "sign":
        if args.signature and not os.path.exists(args.signature):
            emit_error(f"Signature file not found: {args.signature}")
            sys.exit(1)

        engine = SignerEngine(poppler_path=poppler)
        custom_coords = None
        if args.x is not None and args.y is not None:
            custom_coords = (args.x, args.y)

        engine.sign_and_rasterize(args.input_file, args.signature, args.output_folder, dni_front=args.dni_front, dni_back=args.dni_back, custom_coords=custom_coords, attachment_path=args.attachment, output_file=args.output_file, extra_files=args.extra_files, signature_page=args.page_index, signature_width=args.sig_width, signature_rotation=args.sig_rotation)
    elif args.command == "merge":
        if not args.files:
            emit_error("No files specified for merge.")
            sys.exit(1)
        engine = ScannerEngine() # Reusing ScannerEngine for simple tasks
        engine.merge_pdfs(args.files, args.output_folder)
    elif args.command == "to-images":
        engine = ScannerEngine(poppler_path=poppler)
        engine.pdf_to_images(args.input_file, args.output_folder, dpi=args.dpi, image_format=args.format)
    elif args.command == "doc":
        # Every working-document operation: load, pages, stamp, export, save-as
        if not args.spec_file or not os.path.exists(args.spec_file):
            emit_error("No se encontró la orden para el documento.")
            sys.exit(1)
        import document
        document.run(args.spec_file, args.output_file)
    elif args.command == "edit":
        # Page contents: scan the text/image objects, or write them back
        if not args.spec_file or not os.path.exists(args.spec_file):
            emit_error("No se encontró la lista de cambios.")
            sys.exit(1)
        import text_editor
        text_editor.run(args.spec_file, args.output_file)
    elif args.command == "build":
        if not args.spec_file or not os.path.exists(args.spec_file):
            emit_error("No se encontró la lista de páginas.")
            sys.exit(1)
        if not args.output_file:
            emit_error("No se indicó el archivo de salida.")
            sys.exit(1)

        import json as _json
        with open(args.spec_file, "r", encoding="utf-8") as fh:
            spec = _json.load(fh)

        engine = ScannerEngine(poppler_path=poppler)
        engine.build_pdf(spec.get("pages", []), args.output_file)
    else:
        engine = ScannerEngine(poppler_path=poppler)
        engine.process_file(args.input_file, args.output_folder)

if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        import traceback
        # Print full traceback to stderr
        traceback.print_exc()
        # Emit error for UI
        emit_error(str(e))
        sys.exit(1)

