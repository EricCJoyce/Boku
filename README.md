# [B&#333;ku](https://www.ericjoycefilm.com/wastesoftime/boardgames/boku/)
Notes on the creation of B&#333;ku

## Docker container to compile OCaml to WebAssembly
Create the container.
```
sudo docker build -t ocaml-wasm .
```

Confirm its existence.
```
sudo docker images
```

Kill the container.
```
sudo docker image rm ocaml-wasm
```

## Zobrist hash generator

## Client-facing game logic module

## Citation
If this code was helpful to you, please cite this repository.

```
@misc{boku,
  title={Boku in OCaml},
  author={Eric C. Joyce},
  year={2025},
  publisher={Github},
  journal={GitHub repository},
  howpublished={\url{https://github.com/EricCJoyce/Boku}}
}
```
