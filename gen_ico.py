from PIL import Image
import sys
import os

png_path = r'C:\Proyectos\ScannerApp\public\app_logo.png'
ico_path = r'C:\Proyectos\ScannerApp\public\icon.ico'

if os.path.exists(png_path):
    img = Image.open(png_path)
    # The image is already square by generation prompt
    img.save(ico_path, format='ICO', sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
    print(f"Icon saved to {ico_path}")
else:
    print(f"Error: {png_path} not found")
