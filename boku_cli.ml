(* Persistent command-line interface for Boku. *)

let gs = ref (Gamestate.create ())
let state_size = 82

(* Encode bytes as hexadecimal text. *)
let to_hex bytes =
	let buffer = Buffer.create (2 * Bytes.length bytes) in
	Bytes.iter
		(fun byte -> Buffer.add_string buffer (Printf.sprintf "%02x" (Char.code byte)))
		bytes;
	Buffer.contents buffer

(* Decode hexadecimal text into bytes. *)
let of_hex hex =
	if String.length hex <> 2 * state_size then
		invalid_arg "expected 164 hexadecimal digits";
	let bytes = Bytes.create state_size in
	for i = 0 to state_size - 1 do
		let pair = String.sub hex (2 * i) 2 in
		let value = int_of_string ("0x" ^ pair) in
		Bytes.set bytes i (Char.chr value)
	done;
	bytes

(* Send exactly one response to each command. *)
let reply message =
	print_endline message;
	flush stdout

(* Print the board for human inspection without disturbing stdout protocol. *)
let draw gs =
	let prohibited = Gamestate.prohibited gs in
	let offset = ref 80 in
	for row = 10 downto 0 do
		let length = 10 - abs (5 - row) in
		offset := !offset - length;
		output_string stderr (String.make (10 - length) ' ');
		for j = 0 to length - 1 do
			let i = !offset + j in
			let symbol =
				if i = prohibited then 'x'
				else if Gamestate.is_purple i gs then 'P'
				else if Gamestate.is_blue i gs then 'B'
				else '.'
			in
			if j > 0 then output_char stderr ' ';
			output_char stderr symbol
		done;
		output_char stderr '\n'
	done;
	Printf.fprintf stderr "To move: %s\n"
		(if Gamestate.player gs = Gamestate.purple then "Purple" else "Blue");
	Printf.fprintf stderr "Prohibited: %s\n"
		(if prohibited = Gamestate.no_cell then "None" else string_of_int prohibited);
	flush stderr

(* Handle a command; return false to terminate. *)
let handle line =
	let words = String.split_on_char ' ' (String.trim line) in
	match words with
	| ["new"] ->
		gs := Gamestate.create ();
		reply "ok";
		true
	| ["state"] ->
		reply (to_hex (Gamestate.encode_game_state !gs));
		true
	| ["load"; hex] ->
		(try
			Gamestate.decode_game_state (of_hex hex) !gs;
			reply "ok"
		with
		| Invalid_argument message | Failure message -> reply ("error " ^ message));
		true
	| ["draw"] ->
		draw !gs;
		reply "ok";
		true
	| ["moves"] ->
		let moves =
			match Gamestate.game_result !gs with
			| Gamestate.Ongoing -> Gamestate.generate_legal_moves !gs
			| _ -> []
		in
		let entries =
			List.map (fun (placement, capture) -> Printf.sprintf "%d:%d" placement capture) moves
		in
		reply (String.concat " " (string_of_int (List.length moves) :: entries));
		true
	| ["result"] ->
		let outcome =
			match Gamestate.game_result !gs with
			| Gamestate.Ongoing -> "ongoing"
			| Gamestate.Victory player ->
				if player = Gamestate.purple then "purple" else "blue"
			| Gamestate.Draw -> "draw"
		in
		reply outcome;
		true
	| ["features"; player] ->
		(match player with
		| "purple" | "blue" ->
			let friendly = if player = "purple" then Gamestate.purple else Gamestate.blue in
			let input = Features.interpret !gs friendly in
			let bits = String.init (Array.length input) (fun i ->
				if input.(i) = 1.0 then '1' else '0') in
			reply bits
		| _ -> reply "error invalid player");
		true
	| ["play"; placement; capture] ->
		(try
			let move = (int_of_string placement, int_of_string capture) in
			(match Gamestate.game_result !gs with
			| Gamestate.Ongoing -> Gamestate.make_move move !gs
			| _ -> invalid_arg "game is over");
			reply "ok"
		with
		| Invalid_argument message | Failure message -> reply ("error " ^ message));
		true
	| ["quit"] ->
		reply "ok";
		false
	| _ ->
		reply "error unknown command";
		true

let rec loop () =
	match input_line stdin with
	| line -> if handle line then loop ()
	| exception End_of_file -> ()

let () = loop ()
