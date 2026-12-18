"""Repack Electron's verified macOS ZIP on a Windows host without symlinks."""

import copy
import hashlib
import pathlib
import plistlib
import posixpath
import shutil
import stat
import struct
import sys
import zipfile


ORIGINAL_BUNDLE = "Electron.app"


def renamed_path(name, bundle):
    if name == ORIGINAL_BUNDLE or name.startswith(ORIGINAL_BUNDLE + "/"):
        return bundle + name[len(ORIGINAL_BUNDLE):]
    return name


def mode(info):
    return info.external_attr >> 16


def stream_copy(source, destination, info, target_name):
    target = copy.copy(info)
    target.filename = target_name
    target.orig_filename = target_name
    with source.open(info) as reader, destination.open(target, "w") as writer:
        shutil.copyfileobj(reader, writer)


def add_payload(destination, stage, prefix):
    for file in sorted(stage.rglob("*")):
        if file.is_symlink():
            raise RuntimeError(f"Unexpected symlink in application payload: {file}")
        name = prefix + file.relative_to(stage).as_posix()
        if file.is_dir():
            info = zipfile.ZipInfo(name + "/")
            info.create_system = 3
            info.external_attr = ((stat.S_IFDIR | 0o755) << 16) | 0x10
            destination.writestr(info, b"")
        else:
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with file.open("rb") as reader, destination.open(info, "w") as writer:
                shutil.copyfileobj(reader, writer)


def digest(reader):
    value = hashlib.sha256()
    for chunk in iter(lambda: reader.read(1024 * 1024), b""):
        value.update(chunk)
    return value.hexdigest()


def verify_payload(archive, stage, prefix):
    docs_prefix = prefix + "dist/docs"
    if any(name == docs_prefix or name.startswith(docs_prefix + "/") for name in archive.namelist()):
        raise RuntimeError("Unexpected project documentation in the archived renderer")
    expected = {
        prefix + file.relative_to(stage).as_posix(): file
        for file in stage.rglob("*")
        if file.is_file()
    }
    actual = {
        info.filename
        for info in archive.infolist()
        if info.filename.startswith(prefix) and not info.is_dir()
    }
    if actual != expected.keys():
        raise RuntimeError("The archived application payload has an unexpected file list")
    for name, file in expected.items():
        with archive.open(name) as packed, file.open("rb") as source:
            if digest(packed) != digest(source) or name.endswith(".test.mjs"):
                raise RuntimeError(f"Application payload mismatch: {name}")


def verify_executable(archive, path):
    info = archive.getinfo(path)
    with archive.open(info) as reader:
        header = reader.read(8)
    if (
        len(header) != 8
        or struct.unpack("<II", header) != (0xFEEDFACF, 0x0100000C)
        or mode(info) & 0o111 == 0
    ):
        raise RuntimeError(f"Expected an executable arm64 Mach-O: {path}")


def verify_executables(archive, bundle):
    contents = bundle + "/Contents"
    frameworks = contents + "/Frameworks"
    app_info = plistlib.loads(archive.read(contents + "/Info.plist"))
    verify_executable(archive, contents + "/MacOS/" + app_info["CFBundleExecutable"])
    for suffix in ("", " (GPU)", " (Plugin)", " (Renderer)"):
        helper_name = "Electron Helper" + suffix
        helper = frameworks + "/" + helper_name + ".app/Contents"
        info = plistlib.loads(archive.read(helper + "/Info.plist"))
        # Official Electron helper plists omit CFBundleExecutable; macOS uses
        # the bundle's own basename as the executable name in that case.
        verify_executable(archive, helper + "/MacOS/" + info.get("CFBundleExecutable", helper_name))
    verify_executable(
        archive,
        frameworks + "/Electron Framework.framework/Versions/A/Electron Framework",
    )


def verify_links(source, result, bundle):
    expected = {
        renamed_path(info.filename, bundle): (info.external_attr, source.read(info))
        for info in source.infolist()
        if stat.S_ISLNK(mode(info))
    }
    actual = {
        info.filename: (info.external_attr, result.read(info))
        for info in result.infolist()
        if stat.S_ISLNK(mode(info))
    }
    if not expected or actual != expected:
        raise RuntimeError("The archive did not preserve Electron's symbolic links")
    members = {info.filename.rstrip("/") for info in result.infolist()}
    # Resolve relative targets, including links reached through another link.
    for name, (_, data) in actual.items():
        target = data.decode("utf-8")
        if posixpath.isabs(target):
            raise RuntimeError(f"Unexpected absolute symbolic link: {name}")
        resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), target))
        visited = set()
        while True:
            if not resolved.startswith(bundle + "/") or resolved in visited:
                raise RuntimeError(f"Invalid symbolic link target: {name}")
            visited.add(resolved)
            parts = resolved.split("/")
            for count in range(1, len(parts) + 1):
                intermediate = "/".join(parts[:count])
                if intermediate in actual:
                    link = actual[intermediate][1].decode("utf-8")
                    resolved = posixpath.normpath(
                        posixpath.join(posixpath.dirname(intermediate), link, *parts[count:])
                    )
                    break
            else:
                if resolved not in members:
                    raise RuntimeError(f"Missing symbolic link target: {name} -> {resolved}")
                break


def package(archive_path, stage, output, product_name, icon, library):
    # Keep the runtime's executable, helper names and Info.plist intact. Only
    # rename the outer app directory, leaving all relative framework links valid.
    bundle = product_name + ".app"
    prefix = bundle + "/Contents/Resources/app/"
    library_member = bundle + "/Contents/Resources/" + library.name
    default_app = ORIGINAL_BUNDLE + "/Contents/Resources/default_app.asar"
    icon_data = icon.read_bytes()
    with zipfile.ZipFile(archive_path) as source:
        app_info = plistlib.loads(source.read(ORIGINAL_BUNDLE + "/Contents/Info.plist"))
        icon_member = ORIGINAL_BUNDLE + "/Contents/Resources/" + app_info["CFBundleIconFile"]
        source.getinfo(icon_member)
        with zipfile.ZipFile(output, "x", allowZip64=True) as destination:
            for info in source.infolist():
                if info.filename == default_app:
                    continue
                target_name = renamed_path(info.filename, bundle)
                if info.filename == icon_member:
                    target = copy.copy(info)
                    target.filename = target_name
                    target.orig_filename = target_name
                    destination.writestr(target, icon_data)
                else:
                    stream_copy(source, destination, info, target_name)
            add_payload(destination, stage, prefix)
            info = zipfile.ZipInfo(library_member)
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            info.compress_type = zipfile.ZIP_STORED
            with library.open("rb") as reader, destination.open(info, "w") as writer:
                shutil.copyfileobj(reader, writer)

        with zipfile.ZipFile(output) as result:
            if len(result.namelist()) != len(set(result.namelist())):
                raise RuntimeError("Duplicate members in the macOS application archive")
            damaged = result.testzip()
            if damaged:
                raise RuntimeError(f"Invalid archived file: {damaged}")
            # Only the application icon changes content; runtime Unix modes stay intact.
            for original in source.infolist():
                if original.filename == default_app:
                    continue
                packed = result.getinfo(renamed_path(original.filename, bundle))
                if packed.external_attr != original.external_attr or packed.create_system != original.create_system:
                    raise RuntimeError(f"Modified Electron runtime metadata: {original.filename}")
                if original.filename != icon_member and (
                    packed.CRC != original.CRC or packed.file_size != original.file_size
                ):
                    raise RuntimeError(f"Modified Electron runtime member: {original.filename}")
            if result.read(renamed_path(icon_member, bundle)) != icon_data:
                raise RuntimeError("The archived application icon does not match the supplied icon")
            verify_links(source, result, bundle)
            verify_executables(result, bundle)
            verify_payload(result, stage, prefix)
            with result.open(library_member) as packed, library.open("rb") as source_file:
                if digest(packed) != digest(source_file):
                    raise RuntimeError("The archived component library does not match the verified file")
    print(f"Verified arm64 application ZIP: {output}")


if __name__ == "__main__":
    if len(sys.argv) != 7:
        raise SystemExit("Usage: package-mac-zip.py runtime.zip stage output.zip product-name icon.icns library.hdlib")
    package(
        pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3]),
        sys.argv[4], pathlib.Path(sys.argv[5]), pathlib.Path(sys.argv[6]),
    )
