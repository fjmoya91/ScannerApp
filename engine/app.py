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
        engine.get_previews(args.input_file)
    elif args.signature:
        if not os.path.exists(args.signature):
             emit_error(f"Signature file not found: {args.signature}")
             sys.exit(1)
        
        engine = SignerEngine(poppler_path=poppler)
        custom_coords = None
        if args.x is not None and args.y is not None:
            custom_coords = (args.x, args.y)
        
        engine.sign_and_rasterize(args.input_file, args.signature, args.output_folder, dni_front=args.dni_front, dni_back=args.dni_back, custom_coords=custom_coords)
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

