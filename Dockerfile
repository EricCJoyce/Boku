#  Build a Docker image that can compile OCaml into WebAssembly.
#          sudo docker build -t ocaml-wasm .

FROM ocaml/opam:debian-12-ocaml-5.3

USER root

#  Install Binaryen 122.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && curl -fsSL \
       https://github.com/WebAssembly/binaryen/releases/download/version_122/binaryen-version_122-x86_64-linux.tar.gz \
       -o /tmp/binaryen.tar.gz \
    && tar -xzf /tmp/binaryen.tar.gz -C /opt \
    && rm /tmp/binaryen.tar.gz \
    && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/binaryen-version_122/bin:${PATH}"

USER opam

WORKDIR /home/opam

#  Update the online repository and install the OCaml toolchain.
RUN wasm-opt --version \
    && opam repository set-url default https://opam.ocaml.org \
    && opam update -y \
    && opam install -y --no-depexts \
       dune.3.24.2 \
       js_of_ocaml.6.5.0 \
       wasm_of_ocaml-compiler.6.5.0

WORKDIR /home/opam/project

CMD ["/bin/bash"]