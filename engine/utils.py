import sys
import json
import os

def emit(event, data=None):
    """Emit message to stdout in JSON format"""
    msg = {"event": event}
    if data:
        msg["data"] = data
    print(json.dumps(msg), flush=True)

def emit_progress(current, total, status_msg):
    percentage = int((current / total) * 100)
    emit("progress", {
        "current": current,
        "total": total,
        "percentage": percentage,
        "message": status_msg
    })

def emit_error(error_msg):
    emit("error", {"message": str(error_msg)})

def emit_success(output_path):
    emit("complete", {"path": output_path})

def get_unique_filename(directory, filename):
    name, ext = os.path.splitext(filename)
    counter = 1
    new_filename = f"{name}_SCAN{ext}"
    full_path = os.path.join(directory, new_filename)
    
    while os.path.exists(full_path):
        new_filename = f"{name}_SCAN_{counter}{ext}"
        full_path = os.path.join(directory, new_filename)
        counter += 1
    return full_path
