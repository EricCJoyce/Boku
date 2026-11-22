(* Persistent Boku state and JavaScript-facing WebAssembly entry points. *)

(*

sudo docker run --rm -v "$(pwd)":/home/opam/project ocaml-wasm opam exec -- dune build --profile release gamelogic.bc.wasm.js

sudo chown -R $(id -u):$(id -g) .

chmod -R u+rwX,go+rX .

*)

open Js_of_ocaml

let gs = Gamestate.create ()
let move_buffer = ref [||]

(* Invalidate the cached legal moves. *)
let invalidate_moves () =
	move_buffer := [||]

(* Retrieve the placement and capture components of a legal move. *)
let move_placement_client i =
	fst ((!move_buffer).(i))

let move_capture_client i =
	snd ((!move_buffer).(i))

let side_to_move_client () = Gamestate.player gs                    (* In {1, 2}. *)
let is_purple_client i = if Gamestate.is_purple i gs then 1 else 0  (* In {0, 1}. *)
let is_blue_client i = if Gamestate.is_blue i gs then 1 else 0      (* In {0, 1}. *)
let is_empty_client i = if Gamestate.is_empty i gs then 1 else 0    (* In {0, 1}. *)
let prohibited_client () = Gamestate.prohibited gs                  (* In [0, 80) U {255}. *)

(* Regenerate the move buffer and return the number of legal moves. *)
let get_moves_client () =
	(move_buffer :=
		match Gamestate.game_result gs with
		| Gamestate.Ongoing -> Array.of_list (Gamestate.generate_moves gs)
		| _ -> [||]);
	Array.length !move_buffer

(* Apply a two-part move. Terminal positions cannot be advanced. *)
let make_move_client placement capture =
	(match Gamestate.game_result gs with
	| Gamestate.Ongoing -> ()
	| _ -> invalid_arg "Gamelogic: game already ended");
	Gamestate.make_move (placement, capture) gs;
	invalidate_moves ()

let is_terminal () =
	match Gamestate.game_result gs with
	| Gamestate.Ongoing -> false
	| _ -> true

let is_win () =                                                     (* In {0=Ongoing, 1=Purple, 2=Blue, 3=Draw} *)
	match Gamestate.game_result gs with
	| Gamestate.Ongoing -> 0
	| Gamestate.Victory player -> player
	| Gamestate.Draw -> 3

(* Draw the current game state to the JavaScript console. *)
let draw () =
	let encoded = Gamestate.encode_game_state gs in
	ignore (Js.Unsafe.fun_call (Js.Unsafe.pure_js_expr "globalThis.printBokuState") [| Js.Unsafe.inject (Js.bytestring (Bytes.to_string encoded)) |])

(* Literal names are intentional: the JS ABI keeps the familiar _client suffix. *)
let () =
	Js.export "side_to_move_client" (Js.wrap_callback side_to_move_client);
	Js.export "is_purple_client" (Js.wrap_callback is_purple_client);
	Js.export "is_blue_client" (Js.wrap_callback is_blue_client);
	Js.export "is_empty_client" (Js.wrap_callback is_empty_client);
	Js.export "prohibited_client" (Js.wrap_callback prohibited_client);
	Js.export "get_moves_client" (Js.wrap_callback get_moves_client);
	Js.export "move_placement_client" (Js.wrap_callback move_placement_client);
	Js.export "move_capture_client" (Js.wrap_callback move_capture_client);
	Js.export "make_move_client" (Js.wrap_callback make_move_client);
	Js.export "is_terminal" (Js.wrap_callback is_terminal);
	Js.export "is_win" (Js.wrap_callback is_win);
	Js.export "draw" (Js.wrap_callback draw)
