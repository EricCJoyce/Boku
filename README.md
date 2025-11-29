# Boku
Notes on the creation of Boku

# Stratego
Notes on the creation of Stratego

## Docker container to compile Ocaml to WebAssembly
Create the container.
```
sudo docker build -t emscripten-ocaml .
```

Confirm its existence.
```
sudo docker images
```

Kill the container.
```
sudo docker image rm emscripten-ocaml
```

## Zobrist hash generator

## Client-facing game logic module

## Citation
If this code was helpful to you, please cite this repository.

```
@misc{boku,
  title={Boku in Ocaml},
  author={Eric C. Joyce},
  year={2025},
  publisher={Github},
  journal={GitHub repository},
  howpublished={\url{https://github.com/EricCJoyce/Boku}}
}
```
