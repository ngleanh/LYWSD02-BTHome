import argparse
import hashlib
from pathlib import Path
import struct
import subprocess
import tempfile
import uuid
import zlib

ROOT = Path(__file__).resolve().parent
STOCK_SHA256 = "674401d81d98481353b3bf2f192dcc08fa778648e3b7970953e5cc159b2043d0"
VERSION = b"B007"
BUILD_TIMESTAMP = 1797896203
HEADER_SIZE = 64
PRIVATE_UUID_SUFFIX = "3d7f-4e14-9a6b-2f3d4a5c6e70"


def compile_sections(payload: bytearray) -> None:
    sections = {
        "hook": (0x5032, 0x503A),
        "initial": (0x7100, 0x719C),
        "filter": (0x719C, 0x7238),
        "refresh": (0x7248, 0x7260),
        "clock_guard": (0x7260, 0x7272),
        "schedule": (0x7274, 0x72F6),
        "clock_hook": (0x7954, 0x7956),
        "schedule_hook": (0x81AA, 0x81C4),
        "sample_hook": (0x9510, 0x9514),
    }
    with tempfile.TemporaryDirectory() as directory:
        def run(*args):
            subprocess.run(args, cwd=directory, check=True)

        run(
            "arm-none-eabi-gcc", "-mthumb", "-mcpu=cortex-m0", "-Os",
            "-ffreestanding", "-fno-unwind-tables", "-fno-asynchronous-unwind-tables",
            "-fno-exceptions", "-Wall", "-Wextra", "-Werror", "-c",
            str(ROOT / "advert.c"), "-o", "advert.o",
        )
        run("arm-none-eabi-gcc", "-mthumb", "-mcpu=cortex-m0", "-c",
            str(ROOT / "hook.S"), "-o", "hook.o")
        run("arm-none-eabi-ld", "-T", str(ROOT / "link.ld"),
            "advert.o", "hook.o", "-o", "advert.elf")
        for name, (start, end) in sections.items():
            file = f"{name}.bin"
            run("arm-none-eabi-objcopy", "-O", "binary", f"--only-section=.{name}",
                "advert.elf", file)
            code = (Path(directory) / file).read_bytes()
            if not code or start + len(code) > end:
                raise ValueError(f"Invalid section size: {name}")
            payload[start:start + len(code)] = code
    payload[0x7246:0x7248] = bytes.fromhex("00bf")


def replace_uuid(payload: bytearray, offset: int, old: str, new: str) -> None:
    original = uuid.UUID(old).bytes[::-1]
    replacement = uuid.UUID(new).bytes[::-1]
    if payload[offset:offset + 16] != original or payload.count(original) != 1:
        raise ValueError(f"Unexpected UUID at {offset:#x}")
    payload[offset:offset + 16] = replacement


def patch_services(payload: bytearray) -> None:
    clock_ids = [0xB0, 0xB7, 0xB9, 0xBA, 0xBB, 0xBC, 0xBE, 0xC1,
                 0xC2, 0xC3, 0xC4, 0xC8, 0xD2, 0xD3, 0xD4]
    for index, characteristic in enumerate(clock_ids):
        replace_uuid(payload, 0x10C0C + 16 * index,
                     f"ebe0cc{characteristic:02x}-7a0a-4b0c-8a1a-6ff2997da3a6",
                     f"b8d0cc{characteristic:02x}-{PRIVATE_UUID_SUFFIX}")
    for index in range(7):
        replace_uuid(payload, 0x10CFC + 16 * index,
                     f"2b43ccc{index}-2506-415c-a16c-e4cc5f52ef78",
                     f"b8d0aa{index:02x}-{PRIVATE_UUID_SUFFIX}")
    for index in range(2):
        replace_uuid(payload, 0x10D72 + 16 * index,
                     f"fafafa0{index}-fafa-fafa-fafa-fafafafafafa",
                     f"b8d0bb{index:02x}-{PRIVATE_UUID_SUFFIX}")

    # Replace the vendor authentication service descriptor.
    payload[0x105A8:0x105BC] = (
        struct.pack("<I", 1) + uuid.UUID(f"b8d0ee95-{PRIVATE_UUID_SUFFIX}").bytes[::-1]
    )


def build(output: Path) -> None:
    image = bytearray((ROOT / "stock.img").read_bytes())
    if hashlib.sha256(image).hexdigest() != STOCK_SHA256:
        raise ValueError("Unsupported stock image")
    payload = image[HEADER_SIZE:]
    compile_sections(payload)
    patch_services(payload)
    # Stock GAP min/max interval: 1600 units of 0.625 ms = one second.
    # Two seconds balances OTA discovery at weak signal with lower radio activity.
    if payload[0x100C6:0x100CA] != struct.pack("<HH", 1600, 1600):
        raise ValueError("Unexpected advertising interval")
    payload[0x100C6:0x100CA] = struct.pack("<HH", 3200, 3200)
    payload[0x6920:0x6928] = b"F2-" + VERSION + b"\0"
    image[HEADER_SIZE:] = payload
    image[12:28] = (VERSION + b"\0").ljust(16, b"\xff")
    struct.pack_into("<I", image, 28, BUILD_TIMESTAMP)
    struct.pack_into("<I", image, 8, zlib.crc32(payload))
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(image)
    print(f"{hashlib.sha256(image).hexdigest()}  {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", nargs="?", type=Path, default=Path("dist/LYWSD02-BTHome.img"))
    build(parser.parse_args().output)
