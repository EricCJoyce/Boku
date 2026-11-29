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

![Game Logic Schema](Game_Logic_Schema.png)

The **game-logic module** maintains the current state of the actual game (rather than hypothetical states that appear during planning). Because we compile with `wasm_of_ocaml`, control over memory management is taken away from us.
The following functions are exported directly to JavaScript:
- `load_state();`
- `get_state();`
- `side_to_move_client();` returns `_PURPLE_TO_MOVE` or `_BLUE_TO_MOVE`.
- `is_purple_client(0 <= int < 80);` returns {0, 1} indicating whether the given index belongs to purple.
- `is_blue_client(0 <= int < 80);` returns {0, 1} indicating whether the given index belongs to blue.
- `is_empty_client(0 <= int < 80);` returns {0, 1} indicating whether the given index is unoccupied.
- `prohibited_client();` returns [0, 80) U {255}, indicating which index is currently prohibited or 255 if there is no prohibition.
- `get_moves_client();`
- `move_placement_client();`
- `move_capture_client();`
- `move_score_client();`
- `move_quiet_client();`
- `make_move_client();`
- `make_null_move_client();`
- `get_features_client();`
- `is_terminal();`
- `is_win();`
- `draw();`

```
bash ./compile_gamelogic.sh
```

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
