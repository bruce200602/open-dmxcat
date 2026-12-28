"""PlatformIO pre-build script that mirrors ../app into firmware/data for LittleFS."""
import os
import shutil

Import("env")  # noqa: F821 (provided by PlatformIO SCons)

project_dir = env["PROJECT_DIR"]
src_dir = os.path.abspath(os.path.join(project_dir, "..", "app"))
dst_dir = os.path.join(project_dir, "data")

if os.path.isdir(src_dir):
    os.makedirs(dst_dir, exist_ok=True)
    for name in ("index.html", "styles.css", "app.js", "fixtures.js", "manifest.json"):
        src_file = os.path.join(src_dir, name)
        if os.path.isfile(src_file):
            shutil.copy2(src_file, os.path.join(dst_dir, name))
    print(f"[OpenDMXcat] Synced companion PWA assets from {src_dir} -> {dst_dir}")
