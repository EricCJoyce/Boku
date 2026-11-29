#!/usr/bin/env bash
set -euo pipefail

#  Run from the OCaml/Dune project directory, regardless of caller's cwd.
cd "$(dirname "${BASH_SOURCE[0]}")"

#  Build the OCaml WebAssembly loader and its .wasm assets.
sudo docker run --rm -v "$PWD:/home/opam/project" -w /home/opam/project ocaml-wasm opam exec -- dune build --profile release gamelogic.bc.wasm.js

#  Undo ownership/permission changes caused by the container build.
sudo chown -R "$(id -u):$(id -g)" .
chmod -R u+rwX,go+rX .

#  The web server does not advertise application/wasm.
#  Replace the browser's streaming instantiation with ArrayBuffer-based instantiation.
#  Leave the generated .wasm assets and the Node.js code path untouched.
python3 - '_build/default/gamelogic.bc.wasm.js' <<'PY'
import os
import stat
import sys
import tempfile
from pathlib import Path

path = Path(sys.argv[1])
if not path.is_file():
    sys.exit(f'ERROR: Generated loader not found: {path}')

original = path.read_bytes()
old = b'WebAssembly.instantiateStreaming(a,e,r)'
new = b'WebAssembly.instantiate(await (await a).arrayBuffer(),e,r)'

if original.count(old) == 1 and original.count(new) == 0:
    patched = original.replace(old, new, 1)
    # Atomic replacement avoids modifying any Dune hard-linked cache entry.
    fd, temporary = tempfile.mkstemp(prefix=path.name + '.', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as output:
            output.write(patched)
        os.chmod(temporary, stat.S_IMODE(path.stat().st_mode))
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    print(f'Patched: {path}')
elif original.count(old) == 0 and original.count(new) == 1:
    print(f'Already patched: {path}')
else:
    sys.exit('ERROR: Unexpected WebAssembly loader format; patch not applied.')

if new not in path.read_bytes() or old in path.read_bytes():
    sys.exit('ERROR: WebAssembly loader patch verification failed.')
PY

#  Optional syntax check, when Node.js is available on the host.
if command -v node >/dev/null 2>&1; then
    node --check '_build/default/gamelogic.bc.wasm.js'
fi

echo 'OCaml build complete.'
echo 'OCaml-JavaScript edited.'
