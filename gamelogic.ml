(* Independent Boku states and JavaScript-facing WebAssembly entry points. *)

(*

sudo docker run --rm -v "$(pwd)":/home/opam/project ocaml-wasm opam exec -- dune build --profile release gamelogic.bc.wasm.js

sudo chown -R $(id -u):$(id -g) .

chmod -R u+rwX,go+rX .

*)

open Js_of_ocaml

(* Construct a game state and its private move buffer. *)
let create () =
	let gs = Gamestate.create () in
	let move_buffer : Gamestate.scored_move array ref = ref [||] in

	(* Invalidate the cached legal moves. *)
	let invalidate_moves () =
		move_buffer := [||] in

	(* Replace the current game state with a supplied encoding. *)
	let load_state encoded =
		let bytes = Bytes.of_string (Js.to_bytestring encoded) in
		Gamestate.decode_game_state bytes gs;
		invalidate_moves () in

	(* Retrieve the placement and capture components of a legal move. *)
	let move_placement_client i =
		fst ((!move_buffer).(i).move) in

	let move_capture_client i =
		snd ((!move_buffer).(i).move) in

	(* Retrieve the tactical ordering score and quietness of a legal move. *)
	let move_score_client i =
		(!move_buffer).(i).score in

	let move_quiet_client i =
		if (!move_buffer).(i).quiet then 1 else 0 in

	let side_to_move_client () = Gamestate.player gs in             (* In {1, 2}. *)
	                                                                (* In {0, 1}. *)
	let is_purple_client i = if Gamestate.is_purple i gs then 1 else 0 in
	                                                                (* In {0, 1}. *)
	let is_blue_client i = if Gamestate.is_blue i gs then 1 else 0 in
	                                                                (* In {0, 1}. *)
	let is_empty_client i = if Gamestate.is_empty i gs then 1 else 0 in

	let prohibited_client () = Gamestate.prohibited gs in           (* In [0, 80) U {255}. *)

	(* Regenerate the move buffer and return the number of legal moves. *)
	let get_moves_client () =
		(move_buffer :=
			match Gamestate.game_result gs with
			| Gamestate.Ongoing -> Array.of_list (Gamestate.generate_moves gs)
			| _ -> [||]);
		Array.length !move_buffer in

	(* Apply a two-part move. Terminal positions cannot be advanced. *)
	let make_move_client placement capture =
		(match Gamestate.game_result gs with
		| Gamestate.Ongoing -> ()
		| _ -> invalid_arg "Gamelogic: game already ended");
		Gamestate.make_move (placement, capture) gs;
		invalidate_moves () in

	let is_terminal_client () =
		match Gamestate.game_result gs with
		| Gamestate.Ongoing -> false
		| _ -> true in

	(* In {0=Ongoing, 1=Purple, 2=Blue, 3=Draw} *)
	let is_win_client () =
		match Gamestate.game_result gs with
		| Gamestate.Ongoing -> 0
		| Gamestate.Victory player -> player
		| Gamestate.Draw -> 3 in

	(* Search-only threat test: current prohibition expires on a pass. *)
	let is_side_to_move_in_check_client () =
		if Gamestate.opponent_has_winning_placement gs then 1 else 0 in

	(* Retrieve an independent encoding of the current game state. *)
	let get_state () =
		Js.bytestring (Bytes.to_string (Gamestate.encode_game_state gs)) in

	(* Apply a search-only null move. *)
	let make_null_move_client () =
		(match Gamestate.game_result gs with
		| Gamestate.Ongoing -> ()
		| _ -> invalid_arg "Gamelogic: game already ended");
		Gamestate.make_null_move gs;
		invalidate_moves () in

	(* Return the eight channel-first Lunch Meat feature planes. *)
	let get_features_client friendly =
		Js.array (Array.map Js.float (Features.interpret gs friendly)) in

	(* Draw the current game state to the JavaScript console. *)
	let draw () =
		ignore (Js.Unsafe.fun_call (Js.Unsafe.pure_js_expr "globalThis.printBokuState") [| Js.Unsafe.inject (get_state ()) |]) in

	(* Export functions bound to this instance, not to a global game state. *)
	Js.Unsafe.obj
		[|
			"load_state", Js.Unsafe.inject (Js.wrap_callback load_state);
			"get_state", Js.Unsafe.inject (Js.wrap_callback get_state);
			"side_to_move_client", Js.Unsafe.inject (Js.wrap_callback side_to_move_client);
			"is_purple_client", Js.Unsafe.inject (Js.wrap_callback is_purple_client);
			"is_blue_client", Js.Unsafe.inject (Js.wrap_callback is_blue_client);
			"is_empty_client", Js.Unsafe.inject (Js.wrap_callback is_empty_client);
			"prohibited_client", Js.Unsafe.inject (Js.wrap_callback prohibited_client);
			"get_moves_client", Js.Unsafe.inject (Js.wrap_callback get_moves_client);
			"move_placement_client", Js.Unsafe.inject (Js.wrap_callback move_placement_client);
			"move_capture_client", Js.Unsafe.inject (Js.wrap_callback move_capture_client);
			"move_score_client", Js.Unsafe.inject (Js.wrap_callback move_score_client);
			"move_quiet_client", Js.Unsafe.inject (Js.wrap_callback move_quiet_client);
			"make_move_client", Js.Unsafe.inject (Js.wrap_callback make_move_client);
			"make_null_move_client", Js.Unsafe.inject (Js.wrap_callback make_null_move_client);
			"get_features_client", Js.Unsafe.inject (Js.wrap_callback get_features_client);
			"is_side_to_move_in_check_client", Js.Unsafe.inject (Js.wrap_callback is_side_to_move_in_check_client);
			"is_terminal_client", Js.Unsafe.inject (Js.wrap_callback is_terminal_client);
			"is_win_client", Js.Unsafe.inject (Js.wrap_callback is_win_client);
			"draw", Js.Unsafe.inject (Js.wrap_callback draw);
		|]

(* Export a single factory, then notify JavaScript that it is ready. *)
let () =
	Js.export "Boku" (Js.Unsafe.obj
		[|
			"create", Js.Unsafe.inject (Js.wrap_callback create);
		|]);
	ignore (Js.Unsafe.fun_call (Js.Unsafe.get Js.Unsafe.global "bokuGameLogicReady") [||])
