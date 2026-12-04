import os
import sys
import time
import json
import shutil
import subprocess

ARTIFACT_DIR = "/home/rishal/.gemini/antigravity-cli/brain/228144a8-8d98-4c64-80d8-3457718ed1f1"
SCREENSHOT_DIR = "/home/rishal/HireIQ/output/screenshots"
SYNC_FILE = "/tmp/hireiq_sync.json"

os.makedirs(SCREENSHOT_DIR, exist_ok=True)
os.makedirs(ARTIFACT_DIR, exist_ok=True)

# Clean up sync file
if os.path.exists(SYNC_FILE):
    os.remove(SYNC_FILE)

print("🚀 Launching Alacritty terminal window for HireIQ Agent Testing...")
cmd = [
    "alacritty",
    "--title", "HireIQ-Agent-Testing",
    "-e", "/home/rishal/HireIQ/.venv/bin/python", "/home/rishal/HireIQ/test_phases_runner.py"
]

proc = subprocess.Popen(cmd)

# Find window geometry in Hyprland
print("⏳ Waiting for Alacritty window to appear in Hyprland...")
geom = None
for _ in range(30):
    time.sleep(0.5)
    try:
        out = subprocess.check_output(["hyprctl", "clients", "-j"])
        clients = json.loads(out)
        for c in clients:
            if "HireIQ-Agent-Testing" in c.get("title", "") or "HireIQ-Agent-Testing" in c.get("initialTitle", ""):
                at = c.get("at", [0, 0])
                size = c.get("size", [1200, 800])
                geom = f"{at[0]},{at[1]} {size[0]}x{size[1]}"
                print(f"🎯 Window found! Geometry: {geom}")
                break
        if geom:
            break
    except Exception as e:
        print(f"⚠️ Error checking clients: {e}")

if not geom:
    print("⚠️ Could not detect window geometry, falling back to full screen capture.")

# Monitor sync file and capture screenshots
print("📸 Monitoring phase testing and capturing screenshots after each agent...")
captured_phases = set()

while len(captured_phases) < 6:
    time.sleep(0.5)
    if not os.path.exists(SYNC_FILE):
        continue
    
    try:
        with open(SYNC_FILE, "r") as f:
            data = json.load(f)
    except Exception:
        continue
    
    phase = data.get("phase")
    status = data.get("status")
    name = data.get("name")
    
    if status == "ready_for_screenshot" and phase not in captured_phases:
        time.sleep(0.8)  # Let terminal rendering settle
        out_filename = f"phase_{phase}_{name}.png"
        out_path = os.path.join(SCREENSHOT_DIR, out_filename)
        artifact_path = os.path.join(ARTIFACT_DIR, out_filename)
        
        print(f"📷 Capturing Screenshot for Phase {phase}: {name}...")
        
        # Capture window
        if geom:
            capture_cmd = ["grim", "-g", geom, out_path]
        else:
            capture_cmd = ["grim", out_path]
        
        res = subprocess.run(capture_cmd)
        if res.returncode == 0 and os.path.exists(out_path):
            shutil.copy2(out_path, artifact_path)
            print(f"   ✅ Saved: {out_path}")
            print(f"   ✅ Copied to Artifact: {artifact_path}")
            captured_phases.add(phase)
        else:
            print(f"   ❌ grim capture failed, capturing fullscreen...")
            subprocess.run(["grim", out_path])
            if os.path.exists(out_path):
                shutil.copy2(out_path, artifact_path)
                captured_phases.add(phase)
        
        # Notify runner to continue
        with open(SYNC_FILE, "w") as f:
            json.dump({"phase": phase, "status": "captured", "name": name, "timestamp": time.time()}, f)

print(f"\n🎉 All {len(captured_phases)} phase screenshots captured successfully!")
