#!/usr/bin/env python3
"""Merge ESP32 / ESP32-S3 bootloader, partitions, boot_app0, firmware, and LittleFS
into a single flashable factory binary (flash at 0x0 with esptool or Web Flasher).
"""
import argparse
import hashlib
import os
import subprocess
import sys
from pathlib import Path

HOME = Path.home()
ESPTOOL = HOME / ".platformio/packages/tool-esptoolpy/esptool.py"
BOOT_APP0 = HOME / ".platformio/packages/framework-arduinoespressif32/tools/partitions/boot_app0.bin"

TARGETS = {
    "esp32s3": {
        "chip": "esp32s3",
        "flash_mode": "dio",
        "flash_freq": "80m",
        "flash_size": "8MB",
        "bootloader_addr": "0x0000",
        "littlefs_addr": "0x670000",
    },
    "xiao_esp32s3": {
        "chip": "esp32s3",
        "flash_mode": "dio",
        "flash_freq": "80m",
        "flash_size": "8MB",
        "bootloader_addr": "0x0000",
        "littlefs_addr": "0x670000",
    },
    "esp32dev": {
        "chip": "esp32",
        "flash_mode": "dio",
        "flash_freq": "40m",
        "flash_size": "4MB",
        "bootloader_addr": "0x1000",
        "littlefs_addr": "0x290000",
    },
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description="Create merged OpenDMXcat factory firmware .bin")
    parser.add_argument("--env", choices=TARGETS.keys(), required=True)
    parser.add_argument("--out", required=True, help="Output merged .bin path")
    args = parser.parse_args()

    cfg = TARGETS[args.env]
    fw_dir = Path(__file__).resolve().parent.parent
    build_dir = fw_dir / ".pio" / "build" / args.env
    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    bootloader = build_dir / "bootloader.bin"
    partitions = build_dir / "partitions.bin"
    firmware = build_dir / "firmware.bin"
    littlefs = build_dir / "littlefs.bin"

    for p in (ESPTOOL, BOOT_APP0, bootloader, partitions, firmware, littlefs):
        if not p.is_file():
            print(f"ERROR: Missing required input file: {p}", file=sys.stderr)
            return 1

    cmd = [
        sys.executable,
        str(ESPTOOL),
        "--chip", cfg["chip"],
        "merge_bin",
        "-o", str(out_path),
        "--flash_mode", cfg["flash_mode"],
        "--flash_freq", cfg["flash_freq"],
        "--flash_size", cfg["flash_size"],
        cfg["bootloader_addr"], str(bootloader),
        "0x8000", str(partitions),
        "0xe000", str(BOOT_APP0),
        "0x10000", str(firmware),
        cfg["littlefs_addr"], str(littlefs),
    ]
    print("Running:", " ".join(cmd))
    subprocess.run(cmd, check=True)

    size_kb = out_path.stat().st_size / 1024
    print(f"Created {out_path.name} ({size_kb:.1f} KB) SHA256={sha256_file(out_path)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
