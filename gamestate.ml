(* Boku game state. *)

type t =                                                            (* Continuous array of bytes. *)
	{
		data : bytes;
	}

type move = int * int                                               (* Placement and capture, if applicable. *)

type game_result =                                                  (* Game is either ongoing, a win for one of the players, or a draw. *)
	| Ongoing
	| Victory of int
	| Draw

let cell_count = 80                                                 (* Number of cells on the board. *)
let state_size = 82                                                 (* Number of bytes needed to represent a game state. *)

let off_player = 80                                                 (* Offset to the side-to-move byte. *)
let off_prohibited = 81                                             (* Offset to the forbidden index byte. *)

let empty = 0                                                       (* Unoccupied cell. *)
let purple = 1                                                      (* Cell occupied by Purple. *)
let blue = 2                                                        (* Cell occupied by Blue. *)
let no_cell = 255                                                   (* Indication that there is currently no prohibited cell. *)

(* INDICES
r10           75  76  77  78  79                          dl  -6, dr -5
r9          69  70  71  72  73  74          ul +5, ur  +6 dl  -7, dr -6
r8        62  63  64  65  66  67  68        ul +6, ur  +7 dl  -8, dr -7
r7      54  55  56  57  58  59  60  61      ul +7, ur  +8 dl  -9, dr -8
r6    45  46  47  48  49  50  51  52  53    ul +8, ur  +9 dl -10, dr -9
r5  35  36  37  38  39  40  41  42  43  44  ul +9, ur +10 dl -10, dr -9
r4    26  27  28  29  30  31  32  33  34    ul +9, ur +10 dl  -9, dr -8
r3      18  19  20  21  22  23  24  25      ul +8, ur  +9 dl  -8, dr -7
r2        11  12  13  14  15  16  17        ul +7, ur  +8 dl  -7, dr -6
r1           5   6   7   8   9  10          ul +6, ur  +7 dl  -6, dr -5
r0             0   1   2   3   4            ul +5, ur  +6             *)

(* Basic mechanics ********************************************************************************)

(* Get the byte at "i" in given game state "gs". *)
let get_u8 gs i =
	Char.code (Bytes.get gs.data i)

(* Set the byte at "i" in given game state "gs". *)
let set_u8 gs i v =
	if v < 0 || v > 255 then
		invalid_arg "Gamestate: byte out of range";
	Bytes.set gs.data i (Char.chr v)

(* Check index bounds. *)
let check_cell i =
	if i < 0 || i >= cell_count then
		invalid_arg "Gamestate: cell index out of range"

(* Game state record ******************************************************************************)

(* Construct an empty game state with purple to play and nothing prohibited. *)
let create () =
	let gs = { data = Bytes.make state_size '\x00' } in
	set_u8 gs off_player purple;
	set_u8 gs off_prohibited no_cell;
	gs

(* Read-only, game-state accessors. *)
let cell i gs =
	check_cell i;
	get_u8 gs i

let player gs = get_u8 gs off_player
let prohibited gs = get_u8 gs off_prohibited

(* Return a copy of the encoded game state. *)
let encode_game_state gs =
	Bytes.copy gs.data

(* Recover and validate an encoded game state from buffer. *)
let decode_game_state encoding gs =
	if Bytes.length encoding <> state_size then                     (* Validate length. *)
		invalid_arg "Gamestate: invalid encoding length";
	for i = 0 to cell_count - 1 do
		let v = Char.code (Bytes.get encoding i) in
		if v <> empty && v <> purple && v <> blue then              (* Do not admit any values that are outside the set {empty, purple, blue}. *)
			invalid_arg "Gamestate: invalid encoding cell"
	done;
	let p = Char.code (Bytes.get encoding off_player) in
	let f = Char.code (Bytes.get encoding off_prohibited) in
	if p <> purple && p <> blue then                                (* Do not admit any values for player that are outside the set {purple, blue}. *)
		invalid_arg "Gamestate: invalid encoding player";
		                                                            (* Do not admit nonsensical values for the prohibited index. *)
	if f <> no_cell && (f >= cell_count || Char.code (Bytes.get encoding f) <> empty) then
		invalid_arg "Gamestate: invalid encoding prohibition";
	Bytes.blit encoding 0 gs.data 0 state_size                      (* Copy the buffer's contents to the game state. *)

(* Board identities *******************************************************************************)

(* Return true if cell "i" contains a Purple stone. *)
let is_purple i gs =
	check_cell i;
	get_u8 gs i = purple

(* Return true if cell "i" contains a Blue stone. *)
let is_blue i gs =
	check_cell i;
	get_u8 gs i = blue

(* Return true if cell "i" is empty. *)
let is_empty i gs =
	check_cell i;
	get_u8 gs i = empty

(* Return true if cells "i" and "j" contain opposing stones. *)
let opposed i j gs =
	(is_purple i gs && is_blue j gs) || (is_blue i gs && is_purple j gs)

(* Return true if cells "i" and "j" contain stones belonging to the same team. *)
let same_side i j gs =
	(is_purple i gs && is_purple j gs) || (is_blue i gs && is_blue j gs)

(* Board geometry *********************************************************************************)

(* Return the zero-indexed row containing cell "i". *)
let row i =
	if i < 0 || i >= cell_count then
		invalid_arg "GameState: invalid index";
	if i < 5 then 0
	else if i < 11 then 1
	else if i < 18 then 2
	else if i < 26 then 3
	else if i < 35 then 4
	else if i < 45 then 5
	else if i < 54 then 6
	else if i < 62 then 7
	else if i < 69 then 8
	else if i < 75 then 9
	else 10

(* Return cell "i" if it belongs to row "ri", or no_cell. *)
let in_row i ri =
	if i >= 0 && i < cell_count && row i = ri then i
	else no_cell

(* Return the cell up and to the left, or no_cell. *)
let ul i =
	check_cell i;
	let ri = row i in
	if ri = 10 then no_cell
	else
		let j = if ri < 5 then i + 5 + ri else i + 14 - ri in
		in_row j (ri + 1)

(* Return the cell up and to the right, or no_cell. *)
let ur i =
	check_cell i;
	let ri = row i in
	if ri = 10 then no_cell
	else
		let j = if ri < 5 then i + 6 + ri else i + 15 - ri in
		in_row j (ri + 1)

(* Return the cell down and to the left, or no_cell. *)
let dl i =
	check_cell i;
	let ri = row i in
	if ri = 0 then no_cell
	else
		let j = if ri <= 5 then i - 5 - ri else i - 16 + ri in
		in_row j (ri - 1)

(* Return the cell down and to the right, or no_cell. *)
let dr i =
	check_cell i;
	let ri = row i in
	if ri = 0 then no_cell
	else
		let j = if ri <= 5 then i - 4 - ri else i - 15 + ri in
		in_row j (ri - 1)

(* Return the cell immediately to the left, or no_cell. *)
let l i =
	check_cell i;
	if i > 0 && row (i - 1) = row i then i - 1
	else no_cell

(* Return the cell immediately to the right, or no_cell. *)
let r i =
	check_cell i;
	if i < cell_count - 1 && row (i + 1) = row i then i + 1
	else no_cell

(* Move generation ********************************************************************************)

(* Return each stone that could be captured by placing at empty cell "i". *)
let capture_targets i gs =
	let player = get_u8 gs off_player in
	let enemy = if player = purple then blue else purple in
	let targets = ref [] in                                         (* "targets" is an initially empty list. *)

	let examine direction =                                         (* Locally define "examine()". *)
		let a = direction i in                                      (* "a" is "direction" applied to "i". *)
		if a <> no_cell then begin                                  (* If "a" does not run off the board... *)
			let b = direction a in                                  (* "b" is "direction" applied to "a". *)
			if b <> no_cell then begin                              (* If "b" does not run off the board... *)
				let c = direction b in                              (* "c" is "direction" applied to "b". *)
				                                                    (* If "c" does not run off the board and the pattern holds:
				                                                       empty, enemy, enemy, player
				                                                         i      a      b      c *)
				if c <> no_cell && get_u8 gs a = enemy && get_u8 gs b = enemy && get_u8 gs c = player then begin
                                                                    (* If "a" is not a member of "targets", prepend "a" to "targets". *)
					if not (List.mem a !targets) then targets := a :: !targets;
                                                                    (* If "b" is not a member of "targets", prepend "b" to "targets". *)
					if not (List.mem b !targets) then targets := b :: !targets
				end
			end
		end
	in
	List.iter examine [l; r; ul; ur; dl; dr];                       (* Examine all 6 directions. *)
	List.rev !targets                                               (* Reverse "targets". *)

(* Generate legal placements and their optional capture choices. *)
let generate_moves gs =
	let prohibited = get_u8 gs off_prohibited in
	let moves = ref [] in                                           (* "moves" is an initially empty list. *)
	for i = 0 to cell_count - 1 do                                  (* For every index on the board... *)
		if i <> prohibited && is_empty i gs then begin              (* If it is empty and not the prohibited index... *)
			match capture_targets i gs with
			| [] ->                                                 (* "capture_targets" returned an empty list.*)
				moves := (i, no_cell) :: !moves                     (* Prepend ("i", no_cell) to "moves". *)
			| targets ->                                            (* "capture_targets" returned some targets. *)
				List.iter                                           (* This means that "i" admits captures, so prepend all ("i", "captured") to "moves". *)
					(fun captured -> moves := (i, captured) :: !moves)
					targets
		end
	done;
	List.rev !moves                                                 (* Reverse "moves". *)

(* Move application *******************************************************************************)

(* Apply a legal move to game state "gs". *)
let make_move (placement, capture) gs =
	check_cell placement;                                           (* Check that the proposed placement is a valid index. *)
	if not (is_empty placement gs) then                             (* Check that the proposed placement index is empty. *)
		invalid_arg "Gamestate: occupied placement";
	if placement = get_u8 gs off_prohibited then                    (* Check that the proposed placement is not the prohibited index. *)
		invalid_arg "Gamestate: prohibited placement";

	let targets = capture_targets placement gs in                   (* If this placement would cause a capture, make sure a capture is included. *)
	let valid_capture =
		match targets with
		| [] -> capture = no_cell
		| _ -> List.mem capture targets
	in
	if not valid_capture then
		invalid_arg "Gamestate: invalid capture";

	let player = get_u8 gs off_player in
	let opponent = if player = purple then blue else purple in

	set_u8 gs placement player;                                     (* Place the stone. *)
	if capture <> no_cell then                                      (* Apply the capture, if capture applies. *)
		set_u8 gs capture empty;
	set_u8 gs off_prohibited capture;                               (* Update the prohibited index. *)
	set_u8 gs off_player opponent                                   (* Switch side to move. *)

(* Search-only null move: switch players, leave the board unchanged, expire prohibition. *)
let make_null_move gs =
	let player = get_u8 gs off_player in
	let opponent = if player = purple then blue else purple in

	set_u8 gs off_player opponent;
	set_u8 gs off_prohibited no_cell

(* Terminal testing *******************************************************************************)

(* Count consecutive stones in one direction, starting just beyond cell "i". *)
let rec count_direction direction i player gs =
	let j = direction i in
	if j <> no_cell && get_u8 gs j = player then                    (* Without running off the board, recursively proceed in the given direction *)
		1 + count_direction direction j player gs                   (* on condition that stones remain equal to "player". *)
	else 0

(* Return true if the stone at "i" belongs to a line of at least five. *)
let five_at i gs =
	check_cell i;
	let player = get_u8 gs i in
	if player = empty then false
	else
		List.exists                                                 (* Try all three axes, looking for a count of at least five. *)
			(fun (a, b) ->
				1 + count_direction a i player gs + count_direction b i player gs >= 5)
			[(l, r); (ul, dr); (ur, dl)]

(* Return true if "player" has five or more consecutive stones anywhere. *)
let has_five player gs =
	if player <> purple && player <> blue then
		invalid_arg "Gamestate: invalid player";
	let rec scan i =                                                (* Recursively scan the board for either team's run of at least five. *)
		if i = cell_count then false
		else if get_u8 gs i = player && five_at i gs then true
		else scan (i + 1)
	in
	scan 0

(* Return the outcome of the game. *)
let game_result gs =
	if has_five purple gs then Victory purple
	else if has_five blue gs then Victory blue
	else
		match generate_moves gs with
		| [] -> Draw
		| _ -> Ongoing