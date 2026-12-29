import os
import plistlib
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ELECTRON_VERSION = "36.9.5"
APP_VERSION = "1.2.0"
APP_NAME = "学院题库与组卷系统"
BUNDLE_ID = "cn.tcm.intelligentmedicine.questionbank"

ROOT = Path(__file__).resolve().parent.parent
ASAR_PATH = ROOT / "release" / "win-unpacked" / "resources" / "app.asar"
ICNS_PATH = ROOT / "build" / "icon.icns"
RELEASE_DIR = ROOT / "release"
CACHE_DIR = Path(tempfile.gettempdir()) / "tcm-qb-electron-cache"

FIRST_RUN_SCRIPT = f"""#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
APP="$DIR/{APP_NAME}.app"
echo "正在为「{APP_NAME}」解除下载隔离并完成本机签名..."
xattr -cr "$APP" 2>/dev/null || true
codesign --force --deep --sign - "$APP" 2>/dev/null || true
echo "启动中..."
open "$APP"
"""


def download_electron_zip(arch: str) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"electron-v{ELECTRON_VERSION}-darwin-{arch}.zip"
    target = CACHE_DIR / filename
    if target.exists() and target.stat().st_size > 50_000_000:
        print(f"[cache] {target}")
        return target

    urls = [
        f"https://cdn.npmmirror.com/binaries/electron/{ELECTRON_VERSION}/{filename}",
        f"https://github.com/electron/electron/releases/download/v{ELECTRON_VERSION}/{filename}",
    ]
    for url in urls:
        try:
            print(f"[download] {url}")
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            tmp = target.with_suffix(".part")
            with urllib.request.urlopen(req, timeout=120) as resp, open(tmp, "wb") as out:
                while True:
                    chunk = resp.read(1024 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
            tmp.replace(target)
            print(f"[done] {target} ({target.stat().st_size / 1048576:.2f} MB)")
            return target
        except Exception as exc:
            print(f"[warn] failed {url}: {exc}")
    raise RuntimeError(f"Could not download {filename}")


def build_mac_portable(arch: str, label: str) -> Path:
    if not ASAR_PATH.exists():
        raise FileNotFoundError(f"Missing {ASAR_PATH}. Run Windows/asar build first.")
    if not ICNS_PATH.exists():
        raise FileNotFoundError(f"Missing {ICNS_PATH}.")

    src_zip_path = download_electron_zip(arch)
    out_zip_path = RELEASE_DIR / f"{APP_NAME}-Mac{label}便携版-{APP_VERSION}.zip"
    asar_bytes = ASAR_PATH.read_bytes()
    icns_bytes = ICNS_PATH.read_bytes()

    app_prefix = f"{APP_NAME}.app/"

    with zipfile.ZipFile(src_zip_path, "r") as zin, zipfile.ZipFile(
        out_zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as zout:
        for info in zin.infolist():
            name = info.filename
            if not name.startswith("Electron.app/"):
                continue

            rel = name[len("Electron.app/") :]
            if rel == "Contents/Resources/default_app.asar":
                continue
            if rel.startswith("Contents/_CodeSignature/"):
                continue

            new_name = app_prefix + rel
            data = zin.read(name)

            if rel == "Contents/Info.plist":
                plist = plistlib.loads(data)
                plist["CFBundleDisplayName"] = APP_NAME
                plist["CFBundleName"] = APP_NAME
                plist["CFBundleIdentifier"] = BUNDLE_ID
                plist["CFBundleShortVersionString"] = APP_VERSION
                plist["CFBundleVersion"] = APP_VERSION
                plist["NSHumanReadableCopyright"] = "Copyright © 2026 智能医学学院"
                data = plistlib.dumps(plist)
            elif rel == "Contents/Resources/electron.icns":
                data = icns_bytes

            new_info = zipfile.ZipInfo(filename=new_name, date_time=info.date_time)
            new_info.create_system = info.create_system
            new_info.external_attr = info.external_attr
            new_info.compress_type = info.compress_type
            zout.writestr(new_info, data)

        asar_info = zipfile.ZipInfo(filename=f"{app_prefix}Contents/Resources/app.asar")
        asar_info.create_system = 3
        asar_info.external_attr = 0o100644 << 16
        zout.writestr(asar_info, asar_bytes, compress_type=zipfile.ZIP_DEFLATED)

        cmd_info = zipfile.ZipInfo(filename="首次打开请点我.command")
        cmd_info.create_system = 3
        cmd_info.external_attr = 0o100755 << 16
        zout.writestr(
            cmd_info,
            FIRST_RUN_SCRIPT.encode("utf-8"),
            compress_type=zipfile.ZIP_DEFLATED,
        )

    size_mb = out_zip_path.stat().st_size / 1048576
    print(f"[built] {out_zip_path.name} ({size_mb:.2f} MB)")
    return out_zip_path


if __name__ == "__main__":
    build_mac_portable("arm64", "苹果芯片M系列")
    build_mac_portable("x64", "Intel芯片")
