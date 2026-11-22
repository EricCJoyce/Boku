#  Build a Docker image that can compile OCaml into WebAssembly.
#          sudo docker build -t ocaml-wasm .

FROM ocaml/opam:debian-12-ocaml-5.3

WORKDIR /home/opam

#  Install Dune, JavaScript bindings, and the WebAssembly compiler.
RUN opam update -y && opam install -y dune.3.24.2 js_of_ocaml.6.5.0 wasm_of_ocaml-compiler.6.5.0

WORKDIR /home/opam/project

CMD ["/bin/bash"]