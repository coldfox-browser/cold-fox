"""Builds Cold-Fox-Setup.exe: the installer stub + a zip of the browser + a footer.

usage: python pack.py <dist/bin folder> <stub exe> <output exe>
Footer (last 16 bytes): u64 payload offset, 8 bytes magic.
"""
import os, struct, sys, zipfile

SKIP_NAMES = {"xpcshell.exe", "logalloc-replay.exe", "pingsender.exe", "certutil.exe", "pk12util.exe", "dependentlibs.list.gtest"}
SKIP_DIRS = {"gmp-fake", "gmp-fakeopenh264", "gtest"}

src, stub, out = sys.argv[1:4]
data = open(stub, "rb").read()
tmp = out + ".zip"
n = 0
with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for root, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for f in files:
            if f in SKIP_NAMES or f.endswith((".pdb", ".lib", ".exp")):
                continue
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, src).replace("\\", "/"))
            n += 1
payload = open(tmp, "rb").read()
os.remove(tmp)
with open(out, "wb") as o:
    o.write(data)
    o.write(payload)
    o.write(struct.pack("<Q", len(data)) + b"CFXSETUP")
print(f"{n} files, payload {len(payload)/1048576:.1f} MB, setup {(len(data)+len(payload)+16)/1048576:.1f} MB")
